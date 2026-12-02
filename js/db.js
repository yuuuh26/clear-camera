const DB_NAME = 'clear-camera-photos-v1';
let opening;
export function openDatabase() {
  if (opening) return opening;
  opening = new Promise((resolve,reject) => {
    if (!globalThis.indexedDB) { reject(new Error('この環境ではアプリ内保存を使えません。画像ファイルで保存できます。')); return; }
    const req = indexedDB.open(DB_NAME,1);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore('photos',{keyPath:'id'});
      const entries = db.createObjectStore('entries',{keyPath:'id'});
      entries.createIndex('chronological',['createdAt','id']);
    };
    req.onsuccess = () => {req.result.onversionchange=()=>{req.result.close();opening=undefined;};resolve(req.result);};
    req.onerror = () => {opening=undefined;reject(req.error);};
    req.onblocked = () => {opening=undefined;reject(new Error('別のタブを閉じてから、保存を試してください。'));};
  });
  return opening;
}
async function transaction(stores,mode,work) {
  const db = await openDatabase();
  return new Promise((resolve,reject) => {
    const tx = db.transaction(stores,mode);let result;
    tx.oncomplete=()=>resolve(result);
    tx.onabort=()=>reject(tx.error||new Error('保存処理が中断されました。'));
    tx.onerror=()=>{};
    try {work(tx,value=>{result=value;});} catch(error){tx.abort();reject(error);}
  });
}
export async function putPhoto(photo,thumbnail) {
  if (!(photo.blob instanceof Blob) || !photo.blob.size) throw new Error('保存する画像がありません。');
  const {blob,...meta}=photo;
  return transaction(['photos','entries'],'readwrite',(tx,result)=>{
    tx.objectStore('photos').put({id:photo.id,blob});
    tx.objectStore('entries').put({...meta,thumbnail,bytes:blob.size,mime:blob.type});
    result(photo.id);
  });
}
export async function getPhoto(id) {
  return transaction(['photos','entries'],'readonly',(tx,result)=>{
    let image,meta;
    const done=()=>{if(image&&meta)result({...meta,blob:image.blob});};
    const p=tx.objectStore('photos').get(id),e=tx.objectStore('entries').get(id);
    p.onsuccess=()=>{image=p.result;done();};e.onsuccess=()=>{meta=e.result;done();};
  });
}
export async function listPhotos(before=null,limit=40) {
  return transaction(['entries'],'readonly',(tx,result)=>{
    const items=[];result(items);
    const range=before?IDBKeyRange.upperBound(before,true):null;
    const req=tx.objectStore('entries').index('chronological').openCursor(range,'prev');
    req.onsuccess=()=>{const cursor=req.result;if(!cursor||items.length>=limit)return;items.push(cursor.value);if(items.length<limit)cursor.continue();};
  });
}
export async function photoStats() {
  return transaction(['entries'],'readonly',(tx,result)=>{
    const stats={count:0,bytes:0};result(stats);
    const req=tx.objectStore('entries').openCursor();
    req.onsuccess=()=>{const cursor=req.result;if(!cursor)return;stats.count++;stats.bytes+=cursor.value.bytes||0;cursor.continue();};
  });
}
export async function deletePhotos(ids) {
  if(!ids.length)return;
  return transaction(['photos','entries'],'readwrite',tx=>{for(const id of ids){tx.objectStore('photos').delete(id);tx.objectStore('entries').delete(id);}});
}
