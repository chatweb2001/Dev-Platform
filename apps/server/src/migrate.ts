import {pool} from "./db.js";
const sql=`CREATE TABLE IF NOT EXISTS tasks(id UUID PRIMARY KEY,prompt TEXT NOT NULL,source TEXT NOT NULL DEFAULT 'desktop',status TEXT NOT NULL DEFAULT 'queued',result TEXT,error TEXT,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());CREATE INDEX IF NOT EXISTS tasks_created_at_idx ON tasks(created_at DESC);`;
try{await pool.query(sql);console.log("Migration complete");}finally{await pool.end();}
