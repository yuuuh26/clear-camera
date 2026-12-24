import {canvasBlob,defaultEdit} from './utils.js?v=1.1.1';
import {renderCanvas} from './images.js?v=1.1.1';

export const compressionPresets=[
  {id:'detail',name:'画質重視',quality:.92,maxEdge:0},
  {id:'balance',name:'バランス',quality:.75,maxEdge:0},
  {id:'strong',name:'強め',quality:.50,maxEdge:0},
  {id:'compact',name:'容量重視',quality:.75,maxEdge:1600},
  {id:'small',name:'最小優先',quality:.65,maxEdge:1024},
];

export function compressionMethod(option){
  if(option.id==='source')return '';
  if(option.id==='balance')return '解像度維持・文字向け';
  if(option.maxEdge)return `長辺${option.maxEdge}pxまで縮小`;
  return '解像度維持';
}

export function compressionGuide(source){
  const compact=compressionPresets.find(p=>p.id==='compact');
  const longest=Math.max(source.width,source.height);
  const same=longest<=compact.maxEdge;
  return 'バランスは細かい文字向け、容量重視は写真・大きな文字など容量優先向け。両方ともJPEG品質75。'+
    (same?`今回は元の長辺が${longest}px（${compact.maxEdge}px以下）なので、同じ仕上がりです。`:`元の長辺が${compact.maxEdge}px以下なら同じ仕上がりです。`);
}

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
