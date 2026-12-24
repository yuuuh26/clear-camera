import {VERSION,canvasBlob,clamp,resolution,formatBytes,localDate,fileName,errorMessage,defaultEdit,hasEdits} from './utils.js?v=1.1.1';
import {readSettings,writeSettings} from './settings.js?v=1.1.1';
import {CameraController,cameraPermissionGranted} from './camera.js?v=1.1.1';
import {putPhoto,getPhoto,listPhotos,photoStats,deletePhotos,openDatabase} from './db.js';
import {imageDimensions,thumbnailImage,exportImage,resizeExport} from './images.js?v=1.1.1';
import {PhotoViewer} from './viewer.js';
import {compressionPresets,compressionMethod,compressionGuide,compressionChange,generateCompressionOptions} from './compression.js?v=1.1.1';

const $=id=>document.getElementById(id);
const camera=new CameraController($('cameraVideo'));
const settings=readSettings();
let activeView='camera',starting=false,capturing=false,exporting=false,captureToken=0,cameraStopCount=0;
let digitalZoom=1,selectedCameraId,standardCameraId,wideTrackId,lensChanging=false;
const pendingSaves=new Map();
const compactCapture=matchMedia('(max-width:700px), (max-height:540px) and (pointer:coarse)');
let captureMode='quiet',currentPhoto=null,recentPhoto=null,edit=defaultEdit(),cropping=false,selectedMode=false;
let selected=new Set(),galleryEntries=[],galleryURLs=[],recentURL=null,imageURL=null,originalURL=null;
let renderRequest=0,renderedRequest=0,renderRunning=false,renderTimer,lastExport=null,savedEditKey=null;
let deliveryRequest=0,lastDelivery=null;
let toastTimer,pendingInstall,swRegistration,reloadOnUpdate=false;

function toast(message,isError=false,duration=5200){clearTimeout(toastTimer);$('toast').textContent=message;$('toast').classList.toggle('error',isError);$('toast').hidden=false;toastTimer=setTimeout(()=>{$('toast').hidden=true;},duration);}
function on(id,type,handler){$(id).addEventListener(type,event=>{try{Promise.resolve(handler(event)).catch(error=>toast(errorMessage(error),true));}catch(error){toast(errorMessage(error),true);}});}
function persistSettings(){if(!writeSettings(settings))toast('設定を記憶できませんでした。この画面では変更を利用できます。',true);}
function ask(title,message,button='続ける'){
  return new Promise(resolve=>{const dialog=$('confirmDialog');$('dialogTitle').textContent=title;$('dialogMessage').textContent=message;$('dialogConfirm').textContent=button;dialog.returnValue='cancel';dialog.addEventListener('close',()=>resolve(dialog.returnValue==='confirm'),{once:true});dialog.showModal();});
}
function syncCameraState(){
  $('shutter').disabled=!camera.ready||capturing||starting||lensChanging;
  syncZoomControls();
  $('switchCamera').disabled=!camera.ready||camera.devices.length<2||capturing||starting||lensChanging;
  $('startCamera').disabled=starting;
  $('liveResolution').textContent=camera.ready?`${camera.video.videoWidth} × ${camera.video.videoHeight}`:'カメラ停止中';
}
function cameraStopped(message='カメラを使うと撮影できます。'){
  cameraStopCount++;camera.stop();$('cameraGate').hidden=false;$('gateTitle').textContent='その一枚を、静かに。';$('gateMessage').textContent=message;$('startCamera').innerHTML='<svg><use href="#i-camera"/></svg>カメラを使う';
  $('torchToggle').checked=false;for(const id of ['torchRow','exposureRow','focusRow'])$(id).hidden=true;
  document.querySelector('input[name="captureMode"][value="photo"]').disabled=true;syncCameraState();
}
async function navigate(view,autoStart=true){
  if(capturing||exporting){toast('処理が終わるまでお待ちください。');return;}
  if(view!=='camera')cameraStopped();
  activeView=view;document.body.dataset.view=view;
  for(const name of ['camera','gallery','settings'])$(name+'View').hidden=name!==view;
  document.querySelectorAll('.bottom-nav [data-nav]').forEach(button=>{const active=button.dataset.nav===view;button.classList.toggle('active',active);if(active)button.setAttribute('aria-current','page');else button.removeAttribute('aria-current');});
  if(view==='gallery'){
    await Promise.allSettled(pendingSaves.values());
    if(activeView==='gallery')await refreshGallery();
  }
  if(view==='settings'){updateCameraDetails();await updateStorage();}
  window.scrollTo({top:0,behavior:'instant'});
  if(view==='camera'&&autoStart)await startCameraIfAllowed();
}
document.querySelectorAll('[data-nav]').forEach(button=>button.addEventListener('click',()=>navigate(button.dataset.nav).catch(error=>toast(errorMessage(error),true))));

function canStartCamera(){
  return activeView==='camera'&&!document.hidden&&$('editorView').hidden&&!starting&&!capturing;
}
async function startCameraIfAllowed(){
  if(!canStartCamera()||camera.ready)return;
  if(await cameraPermissionGranted()&&!camera.ready)await startCamera();
}
async function startCamera(deviceId){
  if(!canStartCamera())return;
  starting=true;
  const stopCount=cameraStopCount;
  $('cameraGate').hidden=false;$('gateTitle').textContent='カメラを準備しています';$('gateMessage').textContent='利用できる高い解像度を確認中…';$('startCamera').textContent='準備中';syncCameraState();
  try{
    try{
      await camera.start(deviceId??selectedCameraId);
    }catch(error){
      if(deviceId||!selectedCameraId||!['NotFoundError','OverconstrainedError'].includes(error.name))throw error;
      selectedCameraId=undefined;
      await camera.start();
    }
    if(stopCount!==cameraStopCount)throw new DOMException('カメラの起動を中止しました。','AbortError');
    if(activeView!=='camera'||!$('editorView').hidden||document.hidden){cameraStopped();return;}
    selectedCameraId=camera.actual.deviceId||deviceId;
    if(wideTrackId&&selectedCameraId===wideTrackId&&camera.wideZoom){
      try{await camera.setControl('zoom',camera.wideZoom);}catch{wideTrackId=undefined;}
    }
    if(stopCount!==cameraStopCount)throw new DOMException('カメラの起動を中止しました。','AbortError');
    $('cameraGate').hidden=true;
    if(!standardCameraId&&selectedCameraId!==camera.wideDevice?.deviceId)standardCameraId=selectedCameraId;
    const available=!!camera.photoCaps;
    document.querySelector('input[name="captureMode"][value="photo"]').disabled=!available;
    $('hiresDescription').textContent=available?'静止画の解像度で撮影':'このカメラでは利用できません';
    if(!available&&captureMode==='photo'){setCaptureMode('quiet');toast('このカメラでは無音向け撮影を利用します。');}
    updateCameraControls();updateCameraDetails();
    $('captureStatus').textContent='音の有無は、起動・撮影・保存の各操作で実際に確認してください。';
  }catch(error){
    const message=error.name==='NotAllowedError'
      ? 'Chromeでこのサイトのカメラを許可してください。次回も使う場合は「サイトへのアクセス時は許可」を選びます。'
      : errorMessage(error);
    if(stopCount===cameraStopCount){
      cameraStopped(message);toast(message,true);
      return;
    }
  }finally{
    starting=false;
    syncCameraState();
  }
  if(stopCount!==cameraStopCount)void startCameraIfAllowed();
}
on('startCamera','click',()=>startCamera());
on('switchCamera','click',()=>{
  const index=camera.devices.findIndex(device=>device.deviceId===selectedCameraId);
  digitalZoom=1;
  wideTrackId=undefined;
  return startCamera(camera.devices[(index+1)%camera.devices.length]?.deviceId);
});

const zoomButtons=[...document.querySelectorAll('[data-camera-zoom]')];
function syncZoomControls(){
  const ready=camera.ready&&!starting;
  const wideDevice=camera.wideDevice;
  const wideSelected=(!!wideDevice&&selectedCameraId===wideDevice.deviceId)||Number(camera.actual.zoom)<1;
  $('captureZoom').hidden=!ready;
  $('wideCamera').hidden=!(wideDevice||camera.wideZoom);
  $('wideCamera').disabled=capturing||lensChanging;
  $('wideCamera').setAttribute('aria-pressed',String(wideSelected&&digitalZoom===1));
  for(const button of zoomButtons){
    button.disabled=capturing||lensChanging;
    button.setAttribute('aria-pressed',String(Number(button.dataset.cameraZoom)===digitalZoom&&(!wideSelected||digitalZoom>1)));
  }
}
function syncZoomPreview(){
  const feed=$('cameraFeed');
  const {videoWidth:width,videoHeight:height}=camera.video;
  feed.style.setProperty('--camera-scale',String(digitalZoom));
  feed.style.clipPath='';
  if(digitalZoom===1||document.body.dataset.framing==='fill'||!width||!height)return;
  const scale=Math.min(feed.clientWidth/width,feed.clientHeight/height);
  const x=Math.max(0,(feed.clientWidth-width*scale)/2);
  const y=Math.max(0,(feed.clientHeight-height*scale)/2);
  feed.style.clipPath=`inset(${y}px ${x}px)`;
}
new ResizeObserver(syncZoomPreview).observe($('cameraFeed'));
on('cameraVideo','resize',syncZoomPreview);
async function selectZoom(zoom,useWide=false){
  if(!camera.ready||starting||capturing||lensChanging)return;
  const wideDevice=camera.wideDevice?.deviceId;
  const nativeZoom=Number(camera.actual.zoom);
  if(useWide&&wideDevice&&selectedCameraId!==wideDevice){
    digitalZoom=1;
    return startCamera(wideDevice);
  }
  if(!useWide&&wideDevice&&selectedCameraId===wideDevice&&standardCameraId){
    digitalZoom=zoom;
    return startCamera(standardCameraId);
  }
  const target=useWide&&!wideDevice?camera.wideZoom:!useWide&&nativeZoom<1?1:null;
  if(target){
    lensChanging=true;syncCameraState();
    try{
      const settings=await camera.setControl('zoom',target);
      if(!Number.isFinite(settings.zoom)||Math.abs(settings.zoom-target)>.05)throw new Error('このカメラでは広角を切り替えられません。');
      wideTrackId=useWide?selectedCameraId:undefined;
    }finally{lensChanging=false;syncCameraState();}
  }
  digitalZoom=zoom;
  syncZoomPreview();syncZoomControls();
}
on('wideCamera','click',()=>selectZoom(1,true));
for(const button of zoomButtons)button.addEventListener('click',()=>selectZoom(Number(button.dataset.cameraZoom)).catch(error=>toast(errorMessage(error),true)));

function setCaptureMode(mode){captureMode=mode;document.querySelectorAll('input[name="captureMode"]').forEach(input=>input.checked=input.value===mode);$('modeBadge').textContent=mode==='quiet'?'無音向け':'高解像度';}
for(const input of document.querySelectorAll('input[name="captureMode"]'))input.addEventListener('change',async()=>{
  if(capturing){setCaptureMode(captureMode);return;}
  if(input.value==='photo'&&!settings.photoAcknowledged){
    const accepted=await ask('高解像度撮影を試す','端末によって、撮影時に音が出る場合があります。\n周囲で音が出てもよいことを確認してから、撮影ボタンで試してください。','高解像度に切り替える');
    if(!accepted){setCaptureMode('quiet');return;}settings.photoAcknowledged=true;persistSettings();
  }
  setCaptureMode(input.value);
});
function setFinish(value){settings.finish=value;persistSettings();document.querySelectorAll('[data-finish]').forEach(b=>{const active=b.dataset.finish===value;b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active));});$('activeFinishLabel').textContent=value==='text'?'文字くっきり':'自然';$('finishDescription').textContent=value==='text'?'文字の輪郭と明暗を、読みやすく。':'色や質感を、そのまま自然に。';$('previewHint').textContent=value==='text'?'紙と平行に・反射を避けて・ピントを待って':'明るい場所で、文字にピントを合わせて';}
document.querySelectorAll('[data-finish]').forEach(b=>b.addEventListener('click',()=>setFinish(b.dataset.finish)));
on('timerSelect','change',()=>{settings.timer=Number($('timerSelect').value);persistSettings();});
on('gridToggle','change',()=>{settings.grid=$('gridToggle').checked;$('cameraGrid').hidden=!settings.grid;persistSettings();});

function setupRange(row,id,output,key,formatter){
  const cap=camera.capabilities[key];$(row).hidden=!(cap&&typeof cap.min==='number'&&cap.max>cap.min);
  if($(row).hidden)return;
  Object.assign($(id),{min:cap.min,max:cap.max,step:cap.step||((cap.max-cap.min)/100),value:camera.actual[key]??cap.min});
  $(output).textContent=formatter(Number($(id).value));
}
function updateCameraControls(){
  const c=camera.capabilities;$('torchRow').hidden=!c.torch;
  setupRange('exposureRow','exposureSlider','exposureValue','exposureCompensation',n=>n.toFixed(1));
  syncZoomPreview();
  const manual=c.focusMode?.includes('manual')&&c.focusDistance?.max>c.focusDistance?.min;
  $('focusRow').hidden=!manual;
  if(manual){$('focusMode').value='continuous';$('focusSlider').hidden=true;Object.assign($('focusSlider'),{min:c.focusDistance.min,max:c.focusDistance.max,step:c.focusDistance.step||.01,value:camera.actual.focusDistance??c.focusDistance.min});}
}
const controlTimers={};
function bindControl(id,key,output,format){on(id,'input',()=>{
  const value=Number($(id).value);$(output).textContent=format(value);clearTimeout(controlTimers[key]);
  controlTimers[key]=setTimeout(async()=>{if(!camera.ready||capturing)return;try{const actual=await camera.setControl(key,value);$(output).textContent=format(Number(actual[key]??value));}catch(error){toast(errorMessage(error),true);}},110);
});}
bindControl('exposureSlider','exposureCompensation','exposureValue',n=>n.toFixed(1));
on('torchToggle','change',async()=>{const checked=$('torchToggle').checked;try{await camera.setControl('torch',checked);}catch(error){$('torchToggle').checked=!checked;throw error;}});
on('focusMode','change',async()=>{const manual=$('focusMode').value==='manual';$('focusSlider').hidden=!manual;if(manual)await camera.setManualFocus(Number($('focusSlider').value));else await camera.setControl('focusMode',camera.capabilities.focusMode?.includes('continuous')?'continuous':'single-shot');});
on('focusSlider','change',()=>camera.setManualFocus(Number($('focusSlider').value)));
on('cameraViewport','click',async e=>{
  if(!camera.ready||!camera.canPointFocus||e.target.closest('button')||capturing)return;
  const rect=$('cameraFeed').getBoundingClientRect();
  const vw=camera.video.videoWidth,vh=camera.video.videoHeight;
  const offsetX=e.clientX-rect.left,offsetY=e.clientY-rect.top;
  const fillsScreen=document.body.dataset.framing==='fill';
  const baseScale=(fillsScreen?Math.max:Math.min)(rect.width/vw,rect.height/vh);
  if(!fillsScreen&&(Math.abs(offsetX-rect.width/2)>vw*baseScale/2||Math.abs(offsetY-rect.height/2)>vh*baseScale/2))return;
  const scale=baseScale*digitalZoom;
  const x=(offsetX-(rect.width-vw*scale)/2)/(vw*scale);
  const y=(offsetY-(rect.height-vh*scale)/2)/(vh*scale);
  if(x<0||x>1||y<0||y>1)return;
  if(await camera.focusAt(x,y)){const m=$('focusMarker');Object.assign(m.style,{left:`${e.clientX-rect.left}px`,top:`${e.clientY-rect.top}px`});m.hidden=false;setTimeout(()=>{m.hidden=true;},900);toast('ピントの位置を指定しました。',false,1800);}
});

function updateCameraDetails(){
  const rows=[['状態',camera.ready?'起動中':'停止中'],['カメラ',camera.track?.label||'未起動'],['映像の実寸',camera.ready?`${camera.video.videoWidth} × ${camera.video.videoHeight} px`:'未取得'],['高解像度方式',camera.photoCaps?'対応（実写の画素数は撮影後に表示）':'起動したカメラで確認'],['タップ位置のAF',camera.canPointFocus?'位置指定に対応':'非対応・未確認']];
  if(recentPhoto)rows.push(['直近の写真',resolution(recentPhoto.width,recentPhoto.height)]);
  $('cameraDetails').replaceChildren(...rows.map(([name,value])=>{const row=document.createElement('div'),dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=name;dd.textContent=value;row.append(dt,dd);return row;}));
}
function saveRecord(photo,preparedThumbnail){
  if(photo.saved)return Promise.resolve();
  if(pendingSaves.has(photo.id))return pendingSaves.get(photo.id);
  const saving=Promise.resolve().then(async()=>{
    const thumbnail=photo.thumbnail||await preparedThumbnail||await thumbnailImage(photo.blob);
    const {saved,...record}=photo;
    await putPhoto(record,thumbnail);
    photo.saved=true;photo.thumbnail=thumbnail;
    void updateStats();
  }).finally(()=>{
    pendingSaves.delete(photo.id);
    if(currentPhoto===photo)updateSaveState();
  });
  pendingSaves.set(photo.id,saving);
  if(currentPhoto===photo)updateSaveState();
  return saving;
}
function createPhoto(blob,size,mode,preset='natural'){
  return {id:crypto.randomUUID(),blob,width:size.width,height:size.height,createdAt:Date.now(),timezone:Intl.DateTimeFormat().resolvedOptions().timeZone,mode,preset,parentId:null,saved:false};
}
async function previewThumbnail(source){
  const scale=Math.min(1,280/Math.max(source.width,source.height));
  const canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(source.width*scale));
  canvas.height=Math.max(1,Math.round(source.height*scale));
  try{
    canvas.getContext('2d').drawImage(source,0,0,canvas.width,canvas.height);
    return await canvasBlob(canvas,'image/jpeg',.82);
  }finally{canvas.width=canvas.height=0;}
}
function setRecent(photo){
  recentPhoto=photo;
  const url=URL.createObjectURL(photo.thumbnail||photo.blob),old=recentURL;
  recentURL=url;$('recentImage').src=url;$('recentImage').hidden=false;$('recentPhoto').disabled=false;
  if(old)URL.revokeObjectURL(old);
}
on('recentPhoto','click',()=>!capturing&&recentPhoto?openEditor(recentPhoto):null);
function abortCountdown(){captureToken++;$('countdown').hidden=true;}
on('cancelCountdown','click',abortCountdown);
async function capture(){
  if(capturing||starting||lensChanging||!camera.ready)return;
  capturing=true;const token=++captureToken;syncCameraState();
  try{
    for(let seconds=settings.timer;seconds>0;seconds--){if(token!==captureToken||document.hidden)throw new DOMException('撮影を中止しました。','AbortError');$('countdown').hidden=false;$('countdownNumber').textContent=seconds;await new Promise(resolve=>setTimeout(resolve,1000));}
    $('countdown').hidden=true;
    if(token!==captureToken||!camera.ready)throw new DOMException('撮影を中止しました。','AbortError');
    $('captureStatus').textContent='撮影しています…';
    const {clientWidth,clientHeight}=camera.video;
    const aspect=document.body.dataset.framing==='fill'&&clientHeight?clientWidth/clientHeight:null;
    const preset=settings.finish,autoSave=settings.autoSave;
    let frameSize,preparedThumbnail;
    const blob=await camera.capture(captureMode,settings.captureFormat,aspect,digitalZoom,(size,frame)=>{
      frameSize=size;
      if(autoSave&&frame)preparedThumbnail=previewThumbnail(frame).catch(()=>null);
      $('captureStatus').textContent='撮影しました';
      const flash=$('captureFlash');
      flash.classList.remove('flash');void flash.offsetWidth;flash.classList.add('flash');
    });
    const photo=createPhoto(blob,frameSize||await imageDimensions(blob),captureMode,preset);
    setRecent(photo);
    if(autoSave)void saveRecord(photo,preparedThumbnail).then(()=>{if(recentPhoto===photo)setRecent(photo);}).catch(error=>toast(`アプリ内に保存できませんでした。${errorMessage(error)}`,true,8000));
    openEditor(photo);
  }catch(error){if(error.name!=='AbortError')toast(errorMessage(error),true,7500);$('captureStatus').textContent=errorMessage(error);}
  finally{
    capturing=false;$('countdown').hidden=true;syncCameraState();
    if(token!==captureToken)void startCameraIfAllowed();
  }
}
on('shutter','click',capture);
document.addEventListener('keydown',e=>{if(e.code==='Space'&&activeView==='camera'&&$('editorView').hidden&&!$('confirmDialog').open&&!e.target.closest('input,select,button,textarea')){e.preventDefault();capture();}});

const viewer=new PhotoViewer($('photoViewport'),$('imageTransform'),$('editorImage'),$('cropBox'),crop=>{edit.crop=crop;lastExport=null;syncExportButtons();});
viewer.onZoom=percent=>{$('zoomPercent').textContent=`${Math.round(percent)}%`;};
function editKey(){return currentPhoto?`${currentPhoto.id}:${JSON.stringify(edit)}:${$('exportFormat').value}`:'';}
function syncEditControls(){
  for(const [key,id,output] of [['brightness','editBrightness','brightnessOutput'],['contrast','editContrast','contrastOutput'],['sharpness','editSharpness','sharpnessOutput']]){$(id).value=edit[key];$(output).textContent=edit[key];}
  document.querySelectorAll('[data-preset]').forEach(b=>b.classList.toggle('active',b.dataset.preset==='natural'?edit.brightness===0&&edit.contrast===0&&edit.sharpness===0:edit.contrast===16&&edit.sharpness===23&&edit.brightness===0));
}
function syncExportButtons(){
  const ready=!!currentPhoto&&!!lastExport&&lastExport.key===editKey()&&!cropping&&!exporting;
  for(const element of document.querySelectorAll('#editorView input,#editorView select,#editorView [data-preset],#rotatePhoto,#cropPhoto,#resetEdits,#applyCrop,#resetCrop'))element.disabled=exporting;
  const deliveryReady=ready&&lastDelivery?.source===lastExport&&lastDelivery.maxEdge===Number($('exportSize').value);
  $('openCompression').disabled=!ready;
  $('downloadPhoto').disabled=!deliveryReady;
  $('sharePhoto').disabled=!deliveryReady;
  $('saveInApp').disabled=!ready||(!hasEdits(edit)&&currentPhoto.saved)||(savedEditKey===editKey());
  $('saveInApp').textContent=hasEdits(edit)?(savedEditKey===editKey()?'補正を保存済み':'補正をアプリ内に保存'):(currentPhoto?.saved?'原本を保存済み':'アプリ内に保存');
}
function updateSaveState(){
  if(!currentPhoto)return;
  const saving=pendingSaves.has(currentPhoto.id);
  $('saveState').textContent=saving?'原本を保存中…':currentPhoto.saved?'原本を保存済み':'原本は未保存';
  $('saveState').classList.toggle('unsaved',!currentPhoto.saved&&!saving);
  syncExportButtons();
}
function openEditor(photo){
  cameraStopped();clearImageURLs();
  currentPhoto=photo;edit=defaultEdit(photo.preset||'natural');cropping=false;savedEditKey=null;lastExport=null;
  $('editorView').hidden=false;document.body.style.overflow='hidden';$('cropActions').hidden=true;$('cropPhoto').classList.remove('active');$('exportFormat').value='original';$('exportSize').value='0';
  imageURL=originalURL=URL.createObjectURL(photo.blob);
  void viewer.show(imageURL,photo.width,photo.height,true);
  $('editorMeta').textContent=`${resolution(photo.width,photo.height)} · ${formatBytes(photo.blob.size)}`;
  syncEditControls();viewer.setCrop(edit.crop,false);updateSaveState();requestRender(true);
}
function clearImageURLs(){const urls=new Set([imageURL,originalURL]);for(const url of urls)if(url)URL.revokeObjectURL(url);imageURL=null;originalURL=null;}
async function closeEditor(continueShooting=false){
  if(exporting){toast('保存処理が終わるまでお待ちください。');return;}
  if(currentPhoto&&!currentPhoto.saved&&!pendingSaves.has(currentPhoto.id)){
    const discard=await ask('まだアプリ内に保存されていません','画像ファイルを書き出すか、アプリ内に保存すると写真を残せます。\n保存せずに閉じますか？','保存せずに閉じる');
    if(!discard)return;
  }
  renderRequest++;$('editorView').hidden=true;document.body.style.overflow='';clearImageURLs();lastExport=null;cropping=false;
  if(activeView==='gallery')await refreshGallery();
  if(continueShooting){
    await navigate('camera',false);
    if(!camera.ready)await startCamera();
  }else{
    await startCameraIfAllowed();
  }
}
on('closeEditor','click',()=>closeEditor());on('continueCapture','click',()=>closeEditor(true));
function requestRender(reset=false){
  renderRequest++;lastExport=null;lastDelivery=null;$('exportSizeInfo').textContent='準備中…';syncExportButtons();clearTimeout(renderTimer);$('processingOverlay').hidden=!!imageURL;
  if(reset)viewer.fitAll();renderTimer=setTimeout(()=>runRender(reset),90);
}
async function runRender(reset=false){
  if(renderRunning)return;renderRunning=true;
  try{
    while(renderedRequest!==renderRequest&&!$('editorView').hidden){
      const job=renderRequest,photo=currentPhoto,snapshot=structuredClone(edit),isCrop=cropping,format=$('exportFormat').value,key=editKey();
      if(isCrop)snapshot.crop={x:0,y:0,w:1,h:1};
      try{
        const output=await exportImage(photo,snapshot,format);
        if(job!==renderRequest||$('editorView').hidden)continue;
        const url=URL.createObjectURL(output.blob),oldImage=imageURL,oldOriginal=originalURL;
        imageURL=url;originalURL=null;
        await viewer.show(url,output.width,output.height,reset);reset=false;viewer.setCrop(edit.crop,isCrop);
        if(oldImage)URL.revokeObjectURL(oldImage);if(oldOriginal&&oldOriginal!==oldImage)URL.revokeObjectURL(oldOriginal);
        if(!isCrop){
          lastExport={...output,key,photoId:photo.id};
          void prepareDelivery();
        }else{
          $('exportSizeInfo').textContent='';
        }
        $('editorMeta').textContent=`${resolution(output.width,output.height)} · ${formatBytes(output.blob.size)}`;
        $('processingOverlay').hidden=true;
        const toneChanged=snapshot.brightness||snapshot.contrast||snapshot.sharpness;
        if(toneChanged){
          const original=await exportImage(photo,{...snapshot,brightness:0,contrast:0,sharpness:0},'original');
          if(job===renderRequest&&!$('editorView').hidden)originalURL=URL.createObjectURL(original.blob);
        }else originalURL=imageURL;
      }catch(error){if(job===renderRequest){$('processingOverlay').hidden=true;$('exportSizeInfo').textContent='';toast(`画像の準備に失敗しました。${errorMessage(error)}`,true);}}
      renderedRequest=job;syncExportButtons();
    }
  }finally{renderRunning=false;if(!$('editorView').hidden){$('processingOverlay').hidden=true;syncExportButtons();}}
}
for(const [id,key,output]of[['editBrightness','brightness','brightnessOutput'],['editContrast','contrast','contrastOutput'],['editSharpness','sharpness','sharpnessOutput']])on(id,'input',()=>{edit[key]=Number($(id).value);$(output).textContent=edit[key];requestRender();});
document.querySelectorAll('[data-preset]').forEach(button=>button.addEventListener('click',()=>{const preset=defaultEdit(button.dataset.preset);Object.assign(edit,{brightness:preset.brightness,contrast:preset.contrast,sharpness:preset.sharpness});syncEditControls();requestRender();}));
on('rotatePhoto','click',()=>{if(cropping){toast('切り抜き範囲を決定してから回転してください。');return;}edit.rotation=(edit.rotation+90)%360;edit.crop={x:0,y:0,w:1,h:1};requestRender(true);});
on('resetEdits','click',()=>{edit=defaultEdit();cropping=false;$('cropActions').hidden=true;viewer.setCrop(edit.crop,false);syncEditControls();requestRender(true);});
on('cropPhoto','click',()=>{if(!currentPhoto)return;cropping=!cropping;$('cropActions').hidden=!cropping;viewer.setCrop(edit.crop,cropping);requestRender(true);});
on('resetCrop','click',()=>{edit.crop={x:0,y:0,w:1,h:1};viewer.setCrop(edit.crop,true);});
on('applyCrop','click',()=>{cropping=false;$('cropActions').hidden=true;viewer.setCrop(edit.crop,false);requestRender(true);});
async function prepareDelivery(){
  const request=++deliveryRequest;
  const source=lastExport;
  const maxEdge=Number($('exportSize').value);
  lastDelivery=null;
  syncExportButtons();
  $('exportSizeInfo').textContent='準備中…';
  if(!source)return;
  try{
    const output=maxEdge?await resizeExport(source,maxEdge):source;
    if(request!==deliveryRequest||source!==lastExport)return;
    lastDelivery={source,output,maxEdge};
    $('exportSizeInfo').textContent=`${resolution(output.width,output.height)} · ${formatBytes(output.blob.size)}`;
  }catch(error){
    if(request!==deliveryRequest||source!==lastExport)return;
    $('exportSizeInfo').textContent='縮小できませんでした。サイズを選び直してください。';
    toast(errorMessage(error),true);
  }finally{
    syncExportButtons();
  }
}
on('exportFormat','change',()=>requestRender());
on('exportSize','change',prepareDelivery);
on('zoomIn','click',()=>viewer.scale(1.4));on('zoomOut','click',()=>viewer.scale(1/1.4));on('fitPhoto','click',()=>viewer.fitAll());on('actualSize','click',()=>viewer.actualSize());
on('compareOriginal','pointerdown',e=>{e.preventDefault();if(originalURL){$('editorImage').src=originalURL;$('compareOriginal').textContent='原本を表示中';}else toast('原本の表示を準備しています。',false,1800);});
for(const event of ['pointerup','pointercancel','pointerleave','blur'])on('compareOriginal',event,()=>{if(imageURL)$('editorImage').src=imageURL;$('compareOriginal').textContent='原本を見る';});
on('compareOriginal','keydown',e=>{if(e.code==='Space'||e.code==='Enter'){e.preventDefault();if(originalURL)$('editorImage').src=originalURL;}});on('compareOriginal','keyup',()=>{if(imageURL)$('editorImage').src=imageURL;});

async function saveEdited(output){
  await saveRecord(currentPhoto);
  if(!hasEdits(edit)||savedEditKey===editKey())return;
  const result=createPhoto(output.blob,output,'edited','natural');result.parentId=currentPhoto.id;result.edit=structuredClone(edit);await saveRecord(result);savedEditKey=editKey();
}
on('saveInApp','click',async()=>{
  if(!lastExport||lastExport.key!==editKey())return;exporting=true;syncExportButtons();
  try{await saveEdited(lastExport);toast(hasEdits(edit)?'原本を残して、補正した写真を保存しました。':'アプリ内に写真を保存しました。');}
  finally{exporting=false;updateSaveState();}
});
function deliveryFileName(output){
  const variant=output===lastExport?(hasEdits(edit)?'edited':'original'):`small-${Math.max(output.width,output.height)}px`;
  return fileName(currentPhoto,output.blob.type,variant);
}
on('downloadPhoto','click',async()=>{
  const delivery=lastDelivery;
  if(!delivery||delivery.source!==lastExport||lastExport.key!==editKey())return;
  exporting=true;syncExportButtons();
  try{
    const {output,source}=delivery;
    let saveError;
    if(settings.autoSave){try{await saveEdited(source);}catch(error){saveError=error;}}
    const url=URL.createObjectURL(output.blob),a=document.createElement('a');a.href=url;a.download=deliveryFileName(output);a.hidden=true;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
    toast(saveError?`ダウンロードを開始しました。アプリ内の保存は未完了です。${errorMessage(saveError)}`:'ダウンロードを開始しました。端末の保存先を確認してください。',!!saveError,saveError?8000:5200);
  }finally{exporting=false;updateSaveState();}
});
on('sharePhoto','click',async()=>{
  const delivery=lastDelivery;
  if(!delivery||delivery.source!==lastExport||lastExport.key!==editKey())return;
  const {output}=delivery;
  const file=new File([output.blob],deliveryFileName(output),{type:output.blob.type});
  if(!navigator.canShare?.({files:[file]})){toast('この環境では画像の共有を利用できません。端末への保存をご利用ください。');return;}
  exporting=true;syncExportButtons();try{await navigator.share({files:[file],title:'CLEAR CAMERA'});}catch(error){if(error.name!=='AbortError')throw error;}finally{exporting=false;syncExportButtons();}
});


// Comparison uses the exact current edits at full size, not a preview thumbnail.
// It is independent of the regular export controls and never changes the original.
const compressionViewer=new PhotoViewer($('compressionViewport'),$('compressionTransform'),$('compressionImage'),$('compressionCrop'));
compressionViewer.onZoom=percent=>{$('compressionZoomPercent').textContent=`${Math.round(percent)}%`;};
let compressionSession=null,compressionSaving=false;

function compressionReduction(source,option){
  const pct=compressionChange(source.blob.size,option.blob.size);
  if(option.id==='source')return '比較の基準';
  if(pct<=0)return pct<0?`容量 ${Math.abs(pct).toFixed(1)}% 増`:'容量の削減なし';
  return `${pct.toFixed(1)}% 削減`;
}
function compressionControls(){
  const session=compressionSession,option=session?.selected;
  const usable=!!option&&option.id!=='source'&&option.blob.size<session.source.blob.size;
  $('compressionDownload').disabled=!usable||compressionSaving;
  $('compressionSave').disabled=!usable||compressionSaving||session.saved.has(option.id);
  $('compressionSave').textContent=session?.saved.has(option?.id)?'アプリ内に保存済み':'アプリ内に別保存';
  $('compressionShare').disabled=!usable||compressionSaving;
  $('compressionShare').hidden=!(navigator.share&&navigator.canShare);
  $('closeCompression').disabled=compressionSaving;
  for(const button of $('compressionOptions').children)button.disabled=compressionSaving;
}
function chooseCompression(session,option,reset=false){
  if(session!==compressionSession||compressionSaving)return;
  session.selected=option;
  for(const button of $('compressionOptions').children)button.setAttribute('aria-pressed',String(button.dataset.option===option.id));
  void compressionViewer.show(option.url,option.width,option.height,reset);
  $('compressionSelection').textContent=option.id==='source'
    ?'圧縮候補を選び、文字の輪郭を確認してください。'
    :`${option.name} · ${formatBytes(option.blob.size)} · ${compressionReduction(session.source,option)}`;
  if(option.id!=='source'&&option.blob.size>=session.source.blob.size)$('compressionSelection').textContent+='（小さくなっていないため保存対象外）';
  compressionControls();
}
function addCompressionOption(session,option){
  if(session!==compressionSession)return;
  option={...option,url:URL.createObjectURL(option.blob)};
  session.options.push(option);
  const button=document.createElement('button');
  button.className='compression-option';
  button.dataset.option=option.id;
  button.setAttribute('aria-pressed','false');
  const label=document.createElement('strong');label.textContent=option.name;
  const size=document.createElement('span');size.className='compression-size';size.textContent=formatBytes(option.blob.size);
  const detail=document.createElement('small');detail.textContent=`${option.width} × ${option.height} px`;
  const reduction=document.createElement('small');reduction.textContent=option.id==='source'?'比較の基準':`JPEG ${Math.round(option.quality*100)} · ${compressionReduction(session.source,option)}`;
  button.append(label);
  const method=compressionMethod(option);
  if(method){const hint=document.createElement('small');hint.className='compression-method';hint.textContent=method;button.append(hint);}
  button.append(size,detail,reduction);
  button.addEventListener('click',()=>chooseCompression(session,option));
  $('compressionOptions').append(button);
  return option;
}
on('openCompression','click',async()=>{
  if(!lastExport||lastExport.key!==editKey()||cropping||exporting||$('compressionDialog').open)return;
  const source=lastExport,session={source,photo:currentPhoto,edit:structuredClone(edit),options:[],selected:null,saved:new Set()};
  compressionSession=session;
  $('compressionOptions').replaceChildren();
  $('compressionGuide').textContent=compressionGuide(source);
  $('compressionStatus').textContent='圧縮候補を準備中… 0 / '+compressionPresets.length;
  $('compressionDialog').showModal();
  const original=addCompressionOption(session,{...source,id:'source',name:'圧縮前'});
  chooseCompression(session,original,true);
  try{
    await generateCompressionOptions(source,option=>{
      addCompressionOption(session,option);
      const count=session.options.length-1;
      $('compressionStatus').textContent=`圧縮候補を準備中… ${count} / ${compressionPresets.length}`;
      compressionControls();
    },()=>session!==compressionSession);
    if(session===compressionSession)$('compressionStatus').textContent='候補をタップすると、拡大位置を保ったまま切り替わります。';
  }catch(error){
    if(session===compressionSession)$('compressionStatus').textContent='一部の候補を生成できませんでした。'+errorMessage(error);
  }
});
on('closeCompression','click',()=>{if(!compressionSaving)$('compressionDialog').close();});
on('compressionDialog','cancel',event=>{if(compressionSaving)event.preventDefault();});
on('compressionDialog','close',()=>{
  const session=compressionSession;
  compressionSession=null;
  $('compressionImage').removeAttribute('src');
  if(session)for(const option of session.options)URL.revokeObjectURL(option.url);
  $('compressionOptions').replaceChildren();
});
on('compressionZoomIn','click',()=>compressionViewer.scale(1.4));
on('compressionZoomOut','click',()=>compressionViewer.scale(1/1.4));
on('compressionFit','click',()=>compressionViewer.fitAll());
on('compressionActualSize','click',()=>compressionViewer.actualSize());
function compressionFileName(session,option){
  return fileName(session.photo,option.blob.type,`compressed-${option.id}-${Math.max(option.width,option.height)}px`);
}
function selectedCompression(){
  const s=compressionSession,o=s?.selected;
  return o&&o.id!=='source'&&!compressionSaving&&o.blob.size<s.source.blob.size?{session:s,option:o}:null;
}
on('compressionDownload','click',()=>{
  const pair=selectedCompression();if(!pair)return;
  const {session,option}=pair;
  const url=URL.createObjectURL(option.blob),a=document.createElement('a');
  a.href=url;a.download=compressionFileName(session,option);a.hidden=true;
  document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
  $('compressionStatus').textContent='ダウンロードを開始しました。端末の保存先を確認してください。';
});
on('compressionSave','click',async()=>{
  const pair=selectedCompression();if(!pair)return;
  const {session,option}=pair;if(session.saved.has(option.id))return;
  compressionSaving=true;compressionControls();
  try{
    const result=createPhoto(option.blob,option,'compressed','natural');
    result.parentId=session.photo.id;result.edit=session.edit;
    result.compression={quality:option.quality,maxEdge:option.maxEdge,sourceBytes:session.source.blob.size};
    await saveRecord(result);
    session.saved.add(option.id);
    $('compressionStatus').textContent='圧縮した画像をアプリ内に別保存しました。';
  }catch(error){$('compressionStatus').textContent='保存できませんでした。'+errorMessage(error);}
  finally{compressionSaving=false;compressionControls();}
});
on('compressionShare','click',async()=>{
  const pair=selectedCompression();if(!pair)return;
  const {session,option}=pair;
  const file=new File([option.blob],compressionFileName(session,option),{type:option.blob.type});
  if(!navigator.canShare?.({files:[file]})){$('compressionStatus').textContent='この端末では共有できません。端末への保存をご利用ください。';return;}
  compressionSaving=true;compressionControls();
  try{await navigator.share({files:[file],title:'CLEAR CAMERA'});}
  catch(error){if(error.name!=='AbortError')$('compressionStatus').textContent=errorMessage(error);}
  finally{compressionSaving=false;compressionControls();}
});

function chooseFile(){if(capturing||exporting)return;$('photoInput').click();}
on('importButton','click',chooseFile);on('galleryImport','click',chooseFile);
on('photoInput','change',async()=>{
  const file=$('photoInput').files?.[0];$('photoInput').value='';if(!file)return;
  let blob=file;
  if(!file.type){const bytes=new Uint8Array(await file.slice(0,12).arrayBuffer());const mime=bytes[0]===255&&bytes[1]===216?'image/jpeg':bytes[0]===137&&bytes[1]===80?'image/png':String.fromCharCode(...bytes.slice(8,12))==='WEBP'?'image/webp':'';if(mime)blob=file.slice(0,file.size,mime);}
  const size=await imageDimensions(blob);const photo=createPhoto(blob,size,'import','natural');
  if(settings.autoSave){try{await saveRecord(photo);}catch(error){toast(errorMessage(error),true,7500);}}
  await setRecent(photo);await openEditor(photo);
});

async function updateStats(){
  try{const stats=await photoStats();$('photoCount').textContent=stats.count;$('photoStorage').textContent=formatBytes(stats.bytes);$('settingsStorage').textContent=formatBytes(stats.bytes);return stats;}
  catch(error){$('settingsStorage').textContent='保存機能を利用できません';$('photoStorage').textContent='保存機能を利用できません';return {count:0,bytes:0};}
}
function clearGalleryURLs(){galleryURLs.forEach(URL.revokeObjectURL);galleryURLs=[];}
async function refreshGallery(){
  clearGalleryURLs();galleryEntries=[];$('galleryGrid').replaceChildren();selected.clear();updateSelection();
  await updateStats();await loadGalleryPage();
}
async function loadGalleryPage(){
  try{
    const last=galleryEntries.at(-1),items=await listPhotos(last?[last.createdAt,last.id]:null,40);
    galleryEntries.push(...items);$('loadMore').hidden=items.length<40;$('galleryEmpty').hidden=galleryEntries.length>0;
    for(const entry of items){
      const card=document.createElement('button');card.className='photo-card';card.dataset.id=entry.id;card.setAttribute('aria-label',`${localDate(entry.createdAt)}の写真を開く`);
      const img=document.createElement('img');img.alt='保存した写真';img.loading='lazy';if(entry.thumbnail){const url=URL.createObjectURL(entry.thumbnail);galleryURLs.push(url);img.src=url;}
      const caption=document.createElement('span');caption.className='photo-caption';const title=document.createElement('strong');title.textContent=localDate(entry.createdAt);const detail=document.createElement('small');detail.textContent=`${entry.width} × ${entry.height} · ${entry.mode==='compressed'?'圧縮':entry.mode==='edited'?'補正':entry.mode==='photo'?'高解像度':entry.mode==='import'?'読み込み':'無音向け'}`;caption.append(title,detail);
      const check=document.createElement('span');check.className='select-circle';check.hidden=!selectedMode;check.setAttribute('aria-hidden','true');card.append(img,caption,check);$('galleryGrid').append(card);
    }
  }catch(error){toast(`撮影一覧を開けませんでした。${errorMessage(error)}`,true);}
}
on('loadMore','click',loadGalleryPage);
on('galleryGrid','click',async e=>{
  const card=e.target.closest('.photo-card');if(!card)return;
  if(selectedMode){selected.has(card.dataset.id)?selected.delete(card.dataset.id):selected.add(card.dataset.id);updateSelection();return;}
  const photo=await getPhoto(card.dataset.id);if(!photo){toast('写真が見つかりませんでした。',true);await refreshGallery();return;}photo.saved=true;await openEditor(photo);
});
function updateSelection(){
  $('selectionBar').hidden=!selectedMode;$('selectionCount').textContent=`${selected.size}枚選択`;$('deleteSelected').disabled=!selected.size;
  $('selectPhotos').textContent=selectedMode?'完了':'選択';
  for(const card of $('galleryGrid').children){const isSelected=selected.has(card.dataset.id);card.classList.toggle('selected',isSelected);card.querySelector('.select-circle').hidden=!selectedMode;card.querySelector('.select-circle').textContent=isSelected?'✓':'';card.setAttribute('aria-label',selectedMode?`写真を${isSelected?'選択解除':'選択'}`:'写真を開く');}
}
on('selectPhotos','click',()=>{selectedMode=!selectedMode;selected.clear();updateSelection();});
on('deleteSelected','click',async()=>{
  const ids=[...selected];if(!ids.length)return;
  if(!await ask(`${ids.length}枚を削除しますか？`,'選択した写真を、アプリ内の撮影一覧から削除します。\n端末へ書き出した画像ファイルには影響しません。','削除する'))return;
  await deletePhotos(ids);
  if(recentPhoto&&ids.includes(recentPhoto.id)){recentPhoto=null;$('recentPhoto').disabled=true;$('recentImage').hidden=true;if(recentURL)URL.revokeObjectURL(recentURL);recentURL=null;}
  await refreshGallery();toast(`${ids.length}枚をアプリ内から削除しました。`);
});

async function updateStorage(){
  await updateStats();
  try{const estimate=await navigator.storage?.estimate?.();$('siteStorage').textContent=estimate?`サイト全体の目安 ${formatBytes(estimate.usage)} / ${formatBytes(estimate.quota)}`:'サイト全体の容量は確認できません';}catch{$('siteStorage').textContent='容量の目安を取得できません';}
  try{const supported=!!navigator.storage?.persisted;$('persistenceState').textContent=!supported?'非対応':await navigator.storage.persisted()?'有効':'未許可';$('enablePersistence').disabled=!navigator.storage?.persist||$('persistenceState').textContent==='有効';}catch{$('persistenceState').textContent='未確認';}
}
on('enablePersistence','click',async()=>{if(!navigator.storage?.persist)return;const granted=await navigator.storage.persist();await updateStorage();toast(granted?'永続ストレージが有効になりました。':'今回は許可されませんでした。写真ファイルでの保存もご利用ください。');});
on('autoSaveToggle','change',()=>{settings.autoSave=$('autoSaveToggle').checked;persistSettings();});
on('captureFormat','change',()=>{settings.captureFormat=$('captureFormat').value;persistSettings();});
for(const id of ['soundQuiet','soundPhoto'])on(id,'change',()=>{settings[id]=$(id).value;persistSettings();});
const appURL=new URL('./',location.href);appURL.hash='';appURL.search='';
const isLocal=['localhost','127.0.0.1','terminal.local'].includes(location.hostname);
$('appUrl').textContent=isLocal?'公開後に表示します':appURL.href;$('copyUrl').disabled=isLocal;
on('copyUrl','click',async()=>{if(navigator.clipboard?.writeText)await navigator.clipboard.writeText(appURL.href);else{const field=document.createElement('textarea');field.value=appURL.href;document.body.append(field);field.select();const copied=document.execCommand('copy');field.remove();if(!copied)throw new Error('コピーできませんでした。URLを選択してコピーしてください。');}toast('コピーしました。');});
window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();pendingInstall=event;$('installApp').hidden=false;});
on('installApp','click',async()=>{if(!pendingInstall)return;await pendingInstall.prompt();await pendingInstall.userChoice;pendingInstall=null;$('installApp').hidden=true;});
window.addEventListener('appinstalled',()=>{$('installApp').hidden=true;$('installInstructions').textContent='ホーム画面への追加が完了しました。';});
async function setupOffline(){
  if(!('serviceWorker'in navigator))return;
  try{
    swRegistration=await navigator.serviceWorker.register('./sw.js',{scope:'./'});
    const showWaiting=()=>{if(swRegistration.waiting)$('updateBanner').hidden=false;};showWaiting();
    swRegistration.addEventListener('updatefound',()=>{const installing=swRegistration.installing;installing?.addEventListener('statechange',()=>{if(installing.state==='installed'&&navigator.serviceWorker.controller)showWaiting();});});
    navigator.serviceWorker.addEventListener('controllerchange',()=>{if(reloadOnUpdate)location.reload();});
  }catch{toast('オフライン用の準備ができませんでした。通信できる状態では利用できます。',true);}
}
on('applyUpdate','click',()=>{if(capturing||starting||exporting||!$('editorView').hidden){toast('写真の確認・保存を終えてから更新してください。');return;}if(swRegistration?.waiting){reloadOnUpdate=true;swRegistration.waiting.postMessage({type:'ACTIVATE_UPDATE'});}});
document.addEventListener('visibilitychange',()=>{
  if(document.hidden){
    abortCountdown();
    if(camera.track||starting)cameraStopped('カメラを一時停止しました。');
  }else{
    void startCameraIfAllowed();
  }
});
window.addEventListener('pagehide',()=>{if(camera.track||starting)cameraStopped('カメラを一時停止しました。');});
window.addEventListener('pageshow',event=>{if(event.persisted)void startCameraIfAllowed();});
window.addEventListener('beforeunload',event=>{if(capturing||exporting||pendingSaves.size||(currentPhoto&&!currentPhoto.saved&&!$('editorView').hidden)){event.preventDefault();event.returnValue='';}});

function updateFraming(){
  const fill=settings.framing==='fill'||(settings.framing==='auto'&&compactCapture.matches);
  document.body.dataset.framing=fill?'fill':'sensor';
  $('framingSelect').value=fill?'fill':'sensor';
  syncZoomPreview();
}
on('framingSelect','change',()=>{
  settings.framing=$('framingSelect').value;
  updateFraming();
  persistSettings();
});
async function init(){
  $('captureSettings').open=!compactCapture.matches;
  compactCapture.addEventListener('change',event=>{
    $('captureSettings').open=!event.matches;
    updateFraming();
  });
  updateFraming();
  void startCameraIfAllowed();
  $('appVersion').textContent=`v${VERSION}`;$('autoSaveToggle').checked=settings.autoSave;$('captureFormat').value=settings.captureFormat;$('timerSelect').value=settings.timer;$('gridToggle').checked=settings.grid;$('cameraGrid').hidden=!settings.grid;
  $('soundQuiet').value=settings.soundQuiet;$('soundPhoto').value=settings.soundPhoto;setFinish(settings.finish);
  $('sharePhoto').hidden=!(navigator.share&&navigator.canShare);
  try{await openDatabase();await updateStats();const latest=await listPhotos(null,1);if(latest.length){const photo=await getPhoto(latest[0].id);if(photo){photo.saved=true;await setRecent(photo);}}}catch(error){toast(errorMessage(error),true);}
  await setupOffline();
}
init().catch(error=>toast(errorMessage(error),true));
