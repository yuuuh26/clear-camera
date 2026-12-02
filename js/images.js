import {canvasBlob,defaultEdit,hasEdits} from './utils.js';
import {adjustPixels,cropGeometry} from './pixels.js';
let worker,workerBroken=false,jobId=0;const jobs=new Map();
function getWorker(){
  if(workerBroken||!globalThis.Worker)return null;
  if(!worker){try{
    worker=new Worker(new URL('./image-worker.js',import.meta.url),{type:'module'});
    worker.onmessage=({data})=>{const job=jobs.get(data.id);if(!job)return;jobs.delete(data.id);data.error?job.reject(new Error(data.error)):job.resolve(new Uint8ClampedArray(data.buffer));};
    worker.onerror=()=>{workerBroken=true;for(const job of jobs.values())job.reject(new Error('画像処理を開始できませんでした。もう一度試してください。'));jobs.clear();worker.terminate();worker=null;};
  }catch{workerBroken=true;return null;}}
  return worker;
}
async function tone(imageData,settings){
  const w=getWorker();
  if(!w)return adjustPixels(imageData.data,imageData.width,imageData.height,settings);
  return new Promise((resolve,reject)=>{const id=++jobId;jobs.set(id,{resolve,reject});w.postMessage({id,buffer:imageData.data.buffer,width:imageData.width,height:imageData.height,settings},[imageData.data.buffer]);});
}
export async function decodeImage(blob){
  if(globalThis.createImageBitmap){try{return await createImageBitmap(blob);}catch{}}
  const url=URL.createObjectURL(blob),img=new Image();
  try{await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=()=>reject(new Error('この画像を開けませんでした。JPEG・PNGの写真を試してください。'));img.src=url;});return img;}finally{URL.revokeObjectURL(url);}
}
export async function imageDimensions(blob){const source=await decodeImage(blob);const size={width:source.width,height:source.height};source.close?.();return size;}
export async function renderCanvas(blob,edit=defaultEdit(),{maxEdge=0,fullFrame=false,noTone=false}={}){
  const source=await decodeImage(blob);
  try{
    const e=fullFrame?{...edit,crop:{x:0,y:0,w:1,h:1}}:edit;
    const geometry=cropGeometry(source.width,source.height,e);
    const scale=maxEdge?Math.min(1,maxEdge/Math.max(geometry.w,geometry.h)):1;
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(geometry.w*scale));canvas.height=Math.max(1,Math.round(geometry.h*scale));
    const ctx=canvas.getContext('2d',{willReadFrequently:!noTone});
    if(!ctx)throw new Error('画像を処理するためのメモリを確保できませんでした。');
    ctx.scale(canvas.width/geometry.w,canvas.height/geometry.h);
    ctx.translate(-geometry.x,-geometry.y);ctx.translate(geometry.rw/2,geometry.rh/2);ctx.rotate(geometry.rotation*Math.PI/180);
    if(scale<1)ctx.imageSmoothingQuality='high';
    ctx.drawImage(source,-source.width/2,-source.height/2);ctx.resetTransform();
    if(!noTone&&(edit.brightness||edit.contrast||edit.sharpness)){
      const data=ctx.getImageData(0,0,canvas.width,canvas.height);
      const pixels=await tone(data,edit);
      ctx.putImageData(new ImageData(pixels,canvas.width,canvas.height),0,0);
    }
    return {canvas,geometry};
  }finally{source.close?.();}
}
export async function previewImage(blob,edit,options={}){
  const {canvas,geometry}=await renderCanvas(blob,edit,{maxEdge:1400,...options});
  try{return {blob:await canvasBlob(canvas,'image/jpeg',.94),width:canvas.width,height:canvas.height,geometry};}finally{canvas.width=canvas.height=0;}
}
export async function thumbnailImage(blob){
  const {canvas}=await renderCanvas(blob,defaultEdit(),{maxEdge:280,noTone:true});
  try{return await canvasBlob(canvas,'image/jpeg',.82);}finally{canvas.width=canvas.height=0;}
}
export async function exportImage(photo,edit,format='original'){
  if(!hasEdits(edit)&&(format==='original'||format===photo.blob.type))return {blob:photo.blob,width:photo.width,height:photo.height};
  const mime=format==='original'?(['image/jpeg','image/png','image/webp'].includes(photo.blob.type)?photo.blob.type:'image/jpeg'):format;
  const {canvas}=await renderCanvas(photo.blob,edit);
  try{return {blob:await canvasBlob(canvas,mime),width:canvas.width,height:canvas.height};}finally{canvas.width=canvas.height=0;}
}

export async function resizeExport(output,maxEdge){
  if(!maxEdge||Math.max(output.width,output.height)<=maxEdge)return output;
  const {canvas}=await renderCanvas(output.blob,defaultEdit(),{maxEdge,noTone:true});
  try{
    const blob=await canvasBlob(canvas,output.blob.type);
    return {blob,width:canvas.width,height:canvas.height};
  }finally{
    canvas.width=canvas.height=0;
  }
}
