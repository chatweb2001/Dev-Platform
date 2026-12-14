// Put inside an Editor folder. Configure EditorPrefs key DevPlatform.ApiToken first.
using UnityEditor;
using UnityEngine;
using UnityEngine.Networking;
using System.Text;

public static class DevPlatformConnector
{
    private static UnityWebRequest activeRequest;
    private static UnityWebRequestAsyncOperation activeOperation;
    [MenuItem("Dev Platform/Send selected objects")]
    private static void Send()
    {
        var selected = Selection.gameObjects;
        if (selected.Length == 0) { EditorUtility.DisplayDialog("Dev Platform", "Önce nesne seçin.", "Tamam"); return; }
        if (!EditorUtility.DisplayDialog("Dev Platform", selected.Length + " nesnenin adları gönderilecek. Devam?", "Gönder", "İptal")) return;
        var token = EditorPrefs.GetString("DevPlatform.ApiToken", "");
        if (string.IsNullOrWhiteSpace(token)) { Debug.LogError("EditorPrefs DevPlatform.ApiToken ayarlanmamış."); return; }
        var names = System.Array.ConvertAll(selected, x => x.name);
        var payload = new Payload { prompt = "Unity seçili nesneler: " + string.Join(", ", names), source = "unity" };
        activeRequest = new UnityWebRequest("http://127.0.0.1:8787/api/tasks", "POST");
        activeRequest.uploadHandler = new UploadHandlerRaw(Encoding.UTF8.GetBytes(JsonUtility.ToJson(payload)));
        activeRequest.downloadHandler = new DownloadHandlerBuffer();
        activeRequest.SetRequestHeader("Content-Type", "application/json");
        activeRequest.SetRequestHeader("Authorization", "Bearer " + token);
        activeOperation = activeRequest.SendWebRequest();
        EditorApplication.update += Tick;
    }
    private static void Tick()
    {
        if (activeOperation == null || !activeOperation.isDone) return;
        EditorApplication.update -= Tick;
        if (activeRequest.result != UnityWebRequest.Result.Success) Debug.LogError(activeRequest.error);
        else Debug.Log("Dev Platform: " + activeRequest.downloadHandler.text);
        activeRequest.Dispose();
        activeRequest = null;
        activeOperation = null;
    }
    [System.Serializable] private class Payload { public string prompt; public string source; }
}