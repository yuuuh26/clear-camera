import {canvasBlob} from './utils.js?v=1.0.3';
export async function cameraPermissionGranted(permissions=navigator.permissions){
  try{return (await permissions?.query({name:'camera'}))?.state==='granted';}
  catch{return false;}
}
const abortError=()=>new DOMException('撮影を中止しました。','AbortError');
function centeredCrop(width,height,aspect){
  if(!aspect)return {x:0,y:0,width,height};
  const cropWidth=Math.max(1,Math.min(width,Math.round(height*aspect)));
  const cropHeight=Math.max(1,Math.min(height,Math.round(width/aspect)));
  return {x:Math.floor((width-cropWidth)/2),y:Math.floor((height-cropHeight)/2),width:cropWidth,height:cropHeight};
}
async function encodeFrame(source,width,height,aspect,mime){
  const crop=centeredCrop(width,height,aspect);
  const canvas=document.createElement('canvas');
  canvas.width=crop.width;
  canvas.height=crop.height;
  try{
    canvas.getContext('2d').drawImage(source,crop.x,crop.y,crop.width,crop.height,0,0,crop.width,crop.height);
    return await canvasBlob(canvas,mime,.98);
  }finally{
    canvas.width=canvas.height=0;
  }
}
export class CameraController{
  constructor(video){this.video=video;this.stream=null;this.track=null;this.generation=0;this.devices=[];this.photoCaps=null;this.imageCapture=null;this.capabilities={};this.actual={};}
  get ready(){return this.track?.readyState==='live'&&this.video.readyState>=2;}
  stop(){this.generation++;for(const track of this.stream?.getTracks()||[])track.stop();this.stream=null;this.track=null;this.imageCapture=null;this.photoCaps=null;this.video.srcObject=null;}
  async start(deviceId){
    this.stop();const generation=++this.generation;
    if(!navigator.mediaDevices?.getUserMedia)throw new Error('カメラを使うにはHTTPSの公開URLから開いてください。');
    const video={width:{ideal:8192},height:{ideal:6144},frameRate:{ideal:15,max:30}};
    if(deviceId)video.deviceId={exact:deviceId};else video.facingMode={ideal:'environment'};
    let stream;
    try{stream=await navigator.mediaDevices.getUserMedia({video,audio:false});}
    catch(error){if(error.name!=='OverconstrainedError')throw error;stream=await navigator.mediaDevices.getUserMedia({video:deviceId?{deviceId:{exact:deviceId}}:{facingMode:{ideal:'environment'}},audio:false});}
    if(generation!==this.generation){stream.getTracks().forEach(t=>t.stop());throw abortError();}
    this.stream=stream;this.track=stream.getVideoTracks()[0];
    this.capabilities=this.track.getCapabilities?.()||{};
    const caps=this.capabilities,quality={};
    if(caps.width?.max)quality.width={ideal:caps.width.max};
    if(caps.height?.max)quality.height={ideal:caps.height.max};
    if(caps.resizeMode?.includes('none'))quality.resizeMode='none';
    try{if(Object.keys(quality).length)await this.track.applyConstraints(quality);}catch{}
    if(generation!==this.generation)throw abortError();
    if(caps.focusMode?.includes('continuous')){try{await this.track.applyConstraints({advanced:[{focusMode:'continuous'}]});}catch{}}
    if(generation!==this.generation){stream.getTracks().forEach(t=>t.stop());throw abortError();}
    this.actual=this.track.getSettings?.()||{};
    this.video.srcObject=stream;
    try{
      await this.video.play();
      if(this.video.readyState<2)await new Promise((resolve,reject)=>{
        const timeout=setTimeout(()=>{cleanup();reject(new Error('映像を読み込めませんでした。もう一度カメラを開いてください。'));},10000);
        const cleanup=()=>{clearTimeout(timeout);this.video.removeEventListener('loadeddata',loaded);};
        const loaded=()=>{cleanup();resolve();};this.video.addEventListener('loadeddata',loaded,{once:true});
      });
      if(generation!==this.generation)throw abortError();
      const devices=(await navigator.mediaDevices.enumerateDevices()).filter(d=>d.kind==='videoinput');
      if(generation!==this.generation)throw abortError();
      let imageCapture,photoCaps;
      if(globalThis.ImageCapture){
        try{
          imageCapture=new ImageCapture(this.track);
          photoCaps=await imageCapture.getPhotoCapabilities();
        }catch{}
      }
      if(generation!==this.generation)throw abortError();
      this.devices=devices;
      this.imageCapture=imageCapture||null;
      this.photoCaps=photoCaps||null;
      return this.actual;
    }catch(error){if(generation===this.generation)this.stop();throw error;}
  }
  async setControl(key,value){
    if(!this.track)throw new Error('カメラを起動してください。');
    await this.track.applyConstraints({advanced:[{[key]:value}]});this.actual=this.track.getSettings?.()||{};return this.actual;
  }
  async setManualFocus(value){await this.track.applyConstraints({advanced:[{focusMode:'manual',focusDistance:value}]});this.actual=this.track.getSettings?.()||{};}
  get canPointFocus(){return !!(navigator.mediaDevices?.getSupportedConstraints?.().pointsOfInterest&&this.capabilities.focusMode?.includes('single-shot'));}
  async focusAt(x,y){
    if(!this.canPointFocus)return false;
    const track=this.track;await track.applyConstraints({advanced:[{focusMode:'single-shot',pointsOfInterest:[{x,y}]}]});
    if(this.capabilities.focusMode?.includes('continuous'))setTimeout(()=>{if(this.track===track&&track.readyState==='live')track.applyConstraints({advanced:[{focusMode:'continuous'}]}).catch(()=>{});},1000);
    return true;
  }
  async capture(mode='quiet',mime='image/jpeg',aspect=null){
    if(!this.ready)throw new Error('カメラの映像を待ってから撮影してください。');
    const generation=this.generation;
    if(mode==='photo'){
      if(!this.imageCapture||!this.photoCaps)throw new Error('このカメラでは高解像度方式を利用できません。無音向けに切り替えてください。');
      const settings={};
      // Width alone avoids assuming that independent maximum dimensions form a valid pair.
      if(this.photoCaps.imageWidth?.max)settings.imageWidth=this.photoCaps.imageWidth.max;
      if(this.photoCaps.fillLightMode?.includes('off'))settings.fillLightMode='off';
      const blob=await this.imageCapture.takePhoto(settings);
      if(!blob?.size)throw new Error('静止画を取得できませんでした。');
      if(generation!==this.generation)throw abortError();
      if(!aspect)return blob;
      const image=await createImageBitmap(blob);
      try{return await encodeFrame(image,image.width,image.height,aspect,'image/jpeg');}
      finally{image.close();}
    }
    if(aspect)return encodeFrame(this.video,this.video.videoWidth,this.video.videoHeight,aspect,mime);
    let frame;
    if(this.imageCapture?.grabFrame){try{frame=await this.imageCapture.grabFrame();}catch{}}
    if(generation!==this.generation){frame?.close();throw abortError();}
    const width=frame?.width||this.video.videoWidth,height=frame?.height||this.video.videoHeight;
    if(!width||!height)throw new Error('カメラの映像を取得できませんでした。');
    try{return await encodeFrame(frame||this.video,width,height,null,mime);}
    finally{frame?.close();}
  }
}
