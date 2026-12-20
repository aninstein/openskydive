# 长任务唤醒设计的局部实验

从核心仓根目录运行。只使用临时目录和内存库，不连业务系统。结果和边界见[设计稿](../long-running-tasks.md)。这些片段用于设计复核，不是调度服务实现。

## 同进程 Unix socket 和定时器

每次只发一个 4 字节序号，收到 ACK 后才发下一个。这里的流读取仅适用于该微测，生产协议必须支持拆包、合包和长度上限。输出依次为接收、提交后 ACK、定时误差的样本数及 P50、P95、P99、最大值，单位毫秒。

```sh
node --input-type=module <<'NODE'
import {createServer,createConnection} from 'node:net'
import {once} from 'node:events'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,rmSync} from 'node:fs'
import {setTimeout as sleep} from 'node:timers/promises'
const d=mkdtempSync('/tmp/osd-wake-'), sock=d+'/ctl'
const db=new DatabaseSync(d+'/w.db')
db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE wakes(id INTEGER PRIMARY KEY, state TEXT)')
const insert=db.prepare("INSERT INTO wakes VALUES(?, 'ready')")
let sent,received,io=[],end=[],late=[]
const server=createServer(s=>s.on('data',b=>{
  received=performance.now()
  db.exec('BEGIN IMMEDIATE')
  insert.run(b.readUInt32LE())
  db.exec('COMMIT')
  s.write(b)
}))
server.listen(sock);await once(server,'listening')
const client=createConnection(sock);await once(client,'connect')
for(let i=0;i<320;i++){
  const buf=Buffer.alloc(4);buf.writeUInt32LE(i)
  const ack=once(client,'data')
  sent=performance.now();client.write(buf)
  const [a]=await ack
  if(!a.equals(buf))throw Error('ack')
  if(i>=20){io.push(received-sent);end.push(performance.now()-sent)}
}
client.end();server.close();await once(server,'close')
for(let i=0;i<100;i++){
  const start=performance.now()
  await sleep(20)
  late.push(performance.now()-start-20)
}
for(const xs of [io,end,late]){
  xs.sort((a,b)=>a-b)
  console.log(xs.length,[.5,.95,.99,1].map(p=>xs[Math.ceil(xs.length*p)-1].toFixed(3)))
}
console.log(db.prepare('SELECT count(*) AS total FROM wakes').get())
db.close();rmSync(d,{recursive:true})
NODE
```

## 设计稿中的 SQLite 事务

直接读取设计稿 SQL，避免复制出另一套逻辑。先验证八种情况，每种重复执行两次。再用 8 个连接对同一个等待同时提交，循环 100 轮。

```sh
python3 - <<'PY'
import json, re, sqlite3, pathlib
f=pathlib.Path('docs/long-running-tasks.md')
doc=f.read_text()
for x in re.findall(r'```json\n(.*?)\n```',doc,re.S): json.loads(x)
for x in re.findall(r'\]\(([^)]+)\)',doc):
 if not x.startswith("https:"): assert (f.parent / x).exists(),x
assert doc.count('```')%2==0
sql=re.search(r'```sql\n(.*?)\n```',doc,re.S)[1]
db=sqlite3.connect(':memory:',isolation_level=None)
schema="""
CREATE TABLE tasks(task_id TEXT PRIMARY KEY, generation INT, state TEXT, paused INT, deadline INT);
CREATE TABLE waits(wait_id TEXT PRIMARY KEY, task_id TEXT, generation INT, state TEXT, deadline INT, last_revision INT);
CREATE TABLE outbox(wait_id TEXT UNIQUE,task_id TEXT,generation INT,outcome TEXT,evidence_ref TEXT,state TEXT);
"""
db.executescript(schema)
for idx,(case,gen,active,paused,due,rev,expect) in enumerate([
 ('ok',1,'active',0,200,17,1),('stale',1,'active',0,200,15,0),('old generation',2,'active',0,200,17,0),('cancelled',1,'cancelled',0,200,17,0),('paused',1,'active',1,200,17,0),('expired',1,'active',0,99,17,0),('at deadline',1,'active',0,100,17,0),('snapshot',1,'active',0,200,16,1)]):
 tid=str(idx)
 db.execute("INSERT INTO tasks VALUES(?,?,?,?,300)",(tid,gen,active,paused))
 db.execute("INSERT INTO waits VALUES(?,?,1,'armed',?,16)",(tid,tid,due))
 for run in range(2):
  for part in sql.split(';'):
   if part.strip(): db.execute(part,dict(wait_id=tid,generation=1,now=100,revision=rev,outcome='fetch-report',evidence_ref=str(run)))
 rows=db.execute("SELECT evidence_ref FROM outbox WHERE wait_id=?",(tid,)).fetchall()
 assert rows==([('0',)] if expect else []),(case,rows)
 print(case, 'PASS')
print('local links and JSON OK')
db.close()
import tempfile, threading, concurrent.futures
with tempfile.TemporaryDirectory() as path:
 name=path+'/test.db'
 db=sqlite3.connect(name,isolation_level=None)
 db.execute('PRAGMA journal_mode=WAL')
 db.executescript(schema)
 for idx in range(100):
  db.execute("INSERT INTO tasks VALUES(?,1,'active',0,300)",(str(idx),))
  db.execute("INSERT INTO waits VALUES(?,?,1,'armed',200,16)",(str(idx),str(idx)))
 barrier=threading.Barrier(8,timeout=10)
 def run(source):
  c=sqlite3.connect(name,isolation_level=None,timeout=8)
  for i in range(100):
   barrier.wait()
   for part in sql.split(';'):
    if part.strip(): c.execute(part,dict(wait_id=str(i),generation=1,now=100,revision=17,outcome='fetch-report',evidence_ref=str(source)))
  c.close()
 with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool: list(pool.map(run,range(8)))
 print('attempts 800, outbox:',db.execute('SELECT count(*), count(distinct wait_id) FROM outbox').fetchone())
 assert db.execute("SELECT count(*) FROM waits WHERE state='satisfied'").fetchone()==(100,)
 assert db.execute("SELECT count(*) FROM outbox").fetchone()==(100,)
 db.close()
PY
```
