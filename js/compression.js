import {canvasBlob,defaultEdit} from './utils.js?v=1.1.0';
import {renderCanvas} from './images.js?v=1.1.0';

export const compressionPresets=[
  {id:'detail',name:'画質重視',quality:.92,maxEdge:0},
  {id:'balance',name:'バランス',quality:.75,maxEdge:0},
  {id:'strong',name:'強め',quality:.50,maxEdge:0},
  {id:'compact',name:'容量重視',quality:.75,maxEdge:1600},
  {id:'small',name:'最小優先',quality:.65,maxEdge:1024},
];

export function compressionChange(originalBytes,bytes){
  return originalBytes?100*(1-bytes/originalBytes):0;
}

// Decode the already corrected, full-size source once. Generate JPEG options
// sequentially and free canvases as soon as possible. Never enlarge a photo.
export async function generateCompressionOptions(source,onOption,isCancelled=()=>false){
  const {canvas}=await renderCanvas(source.blob,defaultEdit(),{noTone:true});
  try{
    const ctx=canvas.getContext('2d');
    ctx.save();
    ctx.globalCompositeOperation='destination-over';
    ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.restore();
    for(const preset of compressionPresets){
      if(isCancelled())return;
      let scaled=canvas;
      try{
        const scale=preset.maxEdge?Math.min(1,preset.maxEdge/Math.max(canvas.width,canvas.height)):1;
        if(scale<1){
          scaled=document.createElement('canvas');
          scaled.width=Math.max(1,Math.round(canvas.width*scale));
          scaled.height=Math.max(1,Math.round(canvas.height*scale));
          const target=scaled.getContext('2d');
          if(!target)throw new Error('縮小画像を準備できませんでした。');
          target.imageSmoothingQuality='high';
          target.drawImage(canvas,0,0,scaled.width,scaled.height);
        }
        const blob=await canvasBlob(scaled,'image/jpeg',preset.quality);
        if(blob.type!=='image/jpeg')throw new Error('この端末でJPEG圧縮を利用できません。');
        if(isCancelled())return;
        onOption({...preset,blob,width:scaled.width,height:scaled.height});
      }finally{
        if(scaled!==canvas)scaled.width=scaled.height=0;
      }
    }
  }finally{
    canvas.width=canvas.height=0;
  }
}
