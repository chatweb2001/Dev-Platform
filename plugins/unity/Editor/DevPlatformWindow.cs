// Unity eklentisi: Window > Dev-Platform
// Yapay zekâya görev verir (tekli / birlikte / yönetici modu), seçili script'leri bağlam olarak ekler,
// dönen dosya değişikliklerini Assets/ veya Packages/ altına yazar. İsteğe bağlı GitHub'a otomatik aktarım sunucuda yapılır.
// Kurulum: bu klasörü Assets/DevPlatform/Editor/ altına koy (veya Package Manager > Add from disk > package.json).
#if UNITY_EDITOR
using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using UnityEditor;
using UnityEngine;
using UnityEngine.Networking;

namespace DevPlatform
{
    [Serializable] class Change { public string path; public string action; public string content; }
    [Serializable] class TaskDto { public string id; public string status; public string result; public string error; public string commit; public bool readOnly; public Change[] changes; }
    [Serializable] class ChatDto { public string id; }
    [Serializable] class ChatReq { public string title; public string repo; }
    [Serializable] class SubtaskReq { public string provider; public string prompt; }
    [Serializable] class TaskReq { public string mode; public string prompt; public string[] providers; public SubtaskReq[] subtasks; public string repo; public string manager; public bool edit; public bool autoCommit; }

    public class DevPlatformWindow : EditorWindow
    {
        static readonly string[] Modes = { "single", "team", "split", "manager" };
        string server = "http://localhost:3000", token = "", repo = "", providers = "gemini", manager = "", prompt = "";
        int mode; bool autoCommit; string log = ""; Vector2 scroll; string chatId, taskId; double nextPoll;

        [MenuItem("Window/Dev-Platform")]
        static void Open() { GetWindow<DevPlatformWindow>("Dev-Platform"); }

        void OnEnable() { server = EditorPrefs.GetString("dp_server", server); token = EditorPrefs.GetString("dp_token", ""); repo = EditorPrefs.GetString("dp_repo", ""); }

        void OnGUI()
        {
            server = EditorGUILayout.TextField("Sunucu", server);
            token = EditorGUILayout.PasswordField("Oturum anahtarı", token);
            repo = EditorGUILayout.TextField("GitHub deposu (sahip/depo)", repo);
            mode = EditorGUILayout.Popup("Mod", mode, Modes);
            providers = EditorGUILayout.TextField("Yapay zekâlar (virgülle)", providers);
            if (Modes[mode] == "manager") manager = EditorGUILayout.TextField("Yönetici", manager);
            autoCommit = EditorGUILayout.Toggle("GitHub'a otomatik aktar", autoCommit);
            if (Modes[mode] == "split") EditorGUILayout.HelpBox("Her satır: sağlayıcı-kimliği: görev. Örnek: web:claude: UI tasarla", MessageType.Info);
            EditorGUILayout.LabelField("Görev");
            prompt = EditorGUILayout.TextArea(prompt, GUILayout.MinHeight(70));
            if (GUILayout.Button("Seçili script'leri bağlama ekle")) AddSelection();
            GUI.enabled = taskId == null;
            if (GUILayout.Button("Gönder")) Send();
            GUI.enabled = true;
            scroll = EditorGUILayout.BeginScrollView(scroll);
            EditorGUILayout.TextArea(log, EditorStyles.wordWrappedLabel);
            EditorGUILayout.EndScrollView();
        }

        void AddSelection()
        {
            var sb = new StringBuilder(prompt).AppendLine().AppendLine("Mevcut dosyalar:");
            foreach (var o in Selection.objects)
            {
                var p = AssetDatabase.GetAssetPath(o);
                if (p.EndsWith(".cs") || p.EndsWith(".shader") || p.EndsWith(".json") || p.EndsWith(".txt"))
                    sb.AppendLine("--- " + p + " ---").AppendLine(File.ReadAllText(p));
            }
            prompt = sb.ToString();
        }

        void Send()
        {
            EditorPrefs.SetString("dp_server", server); EditorPrefs.SetString("dp_token", token); EditorPrefs.SetString("dp_repo", repo);
            log = "Gönderiliyor...\n";
            Call("POST", "/chats", JsonUtility.ToJson(new ChatReq { title = "Unity: " + (prompt.Length > 40 ? prompt.Substring(0, 40) : prompt), repo = string.IsNullOrEmpty(repo) ? null : repo }), body =>
            {
                chatId = JsonUtility.FromJson<ChatDto>(body).id;
                var providerIds = providers.Split(new[] { ',' }, StringSplitOptions.RemoveEmptyEntries);
                var req = new TaskReq
                {
                    mode = Modes[mode], prompt = prompt, providers = providerIds,
                    repo = string.IsNullOrEmpty(repo) ? null : repo, manager = string.IsNullOrEmpty(manager) ? null : manager,
                    edit = true, autoCommit = autoCommit && !string.IsNullOrEmpty(repo)
                };
                if (req.mode == "split")
                {
                    var assignments = new List<SubtaskReq>();
                    var lines = prompt.Split(new[] { '\\r', '\\n' }, StringSplitOptions.RemoveEmptyEntries);
                    foreach (var line in lines)
                    {
                        foreach (var provider in providerIds)
                        {
                            var prefix = provider.Trim() + ":";
                            if (line.TrimStart().StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                            {
                                var work = line.TrimStart().Substring(prefix.Length).Trim();
                                if (work.Length > 0) assignments.Add(new SubtaskReq { provider = provider.Trim(), prompt = work });
                                break;
                            }
                        }
                    }
                    req.subtasks = assignments.ToArray();
                    req.prompt = null;
                    if (req.subtasks.Length == 0) { log += "Ayrı görev satırı bulunamadı. Sağlayıcı: görev biçimini kullanın.\\n"; Repaint(); return; }
                }
                Call("POST", "/chats/" + chatId + "/tasks", JsonUtility.ToJson(req), b2 =>
                {
                    taskId = JsonUtility.FromJson<TaskDto>(b2).id;
                    log += "Görev sunucuda çalışıyor (pencereyi kapatsan da devam eder)...\n";
                    nextPoll = EditorApplication.timeSinceStartup + 2;
                    EditorApplication.update += Poll;
                });
            });
        }

        void Poll()
        {
            if (EditorApplication.timeSinceStartup < nextPoll || taskId == null) return;
            nextPoll = EditorApplication.timeSinceStartup + 2.5;
            var id = taskId; taskId = "__polling__";
            Call("GET", "/tasks/" + id, null, body =>
            {
                var t = JsonUtility.FromJson<TaskDto>(body);
                if (t.status == "queued" || t.status == "running") { taskId = id; return; }
                EditorApplication.update -= Poll; taskId = null;
                if (t.status == "failed") { log += "HATA: " + t.error + "\n"; Repaint(); return; }
                log += t.result + "\n";
                ApplyChanges(t);
                Repaint();
            });
        }

        void ApplyChanges(TaskDto t)
        {
            if (t.changes == null || t.changes.Length == 0) return;
            var root = Directory.GetParent(Application.dataPath).FullName;
            int n = 0;
            foreach (var c in t.changes)
            {
                // Güvenlik: sadece Assets/ ve Packages/ altına yaz
                if (c.path.Contains("..") || !(c.path.StartsWith("Assets/") || c.path.StartsWith("Packages/"))) { log += "Atlandı: " + c.path + "\n"; continue; }
                var full = Path.Combine(root, c.path);
                if (c.action == "delete") { if (File.Exists(full)) File.Delete(full); n++; continue; }
                Directory.CreateDirectory(Path.GetDirectoryName(full));
                File.WriteAllText(full, c.content);
                n++;
            }
            AssetDatabase.Refresh();
            log += n + " dosya projeye uygulandı." + (string.IsNullOrEmpty(t.commit) ? (t.readOnly ? " (GitHub'a yazma yetkisi yok)" : "") : " GitHub: " + t.commit) + "\n";
        }

        void Call(string method, string path, string json, Action<string> ok)
        {
            var req = new UnityWebRequest(server.TrimEnd('/') + path, method);
            if (json != null) { req.uploadHandler = new UploadHandlerRaw(Encoding.UTF8.GetBytes(json)); }
            req.downloadHandler = new DownloadHandlerBuffer();
            req.SetRequestHeader("Content-Type", "application/json");
            req.SetRequestHeader("Authorization", "Bearer " + token);
            var op = req.SendWebRequest();
            EditorApplication.CallbackFunction wait = null;
            wait = () =>
            {
                if (!op.isDone) return;
                EditorApplication.update -= wait;
                if (req.result != UnityWebRequest.Result.Success) { log += "İstek hatası: " + req.error + " " + req.downloadHandler.text + "\n"; taskId = null; EditorApplication.update -= Poll; Repaint(); }
                else ok(req.downloadHandler.text);
                req.Dispose();
            };
            EditorApplication.update += wait;
        }
    }
}
#endif
