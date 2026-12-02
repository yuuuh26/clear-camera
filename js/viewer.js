import {clamp} from './utils.js';
export class PhotoViewer {
  constructor(viewport,transform,img,cropBox,onCrop){
    Object.assign(this,{viewport,transform,img,cropBox,onCrop});this.width=1;this.height=1;this.zoom=1;this.pan={x:0,y:0};this.points=new Map();this.crop={x:0,y:0,w:1,h:1};this.cropping=false;
    viewport.addEventListener('pointerdown',e=>this.pointerDown(e));
    viewport.addEventListener('pointermove',e=>this.pointerMove(e));
    viewport.addEventListener('pointerup',e=>this.pointerUp(e));viewport.addEventListener('pointercancel',e=>this.pointerUp(e));
    viewport.addEventListener('wheel',e=>{e.preventDefault();this.scale(e.deltaY<0?1.18:1/1.18);},{passive:false});
    viewport.addEventListener('dblclick',()=>this.actualSize());
    cropBox.addEventListener('pointerdown',e=>this.startCrop(e));
    cropBox.addEventListener('pointermove',e=>this.moveCrop(e));
    for(const type of ['pointerup','pointercancel'])cropBox.addEventListener(type,e=>{if(this.cropDrag){this.cropDrag=null;if(cropBox.hasPointerCapture(e.pointerId))cropBox.releasePointerCapture(e.pointerId);}});
    this.observer=new ResizeObserver(()=>{if(!viewport.closest('[hidden]'))this.layout();});this.observer.observe(viewport);
  }
  async show(url,width,height,reset=true){
    this.width=width;this.height=height;this.img.src=url;
    try{await this.img.decode();}catch{}
    if(reset){this.zoom=1;this.pan={x:0,y:0};}
    this.layout();
  }
  layout(){
    const w=Math.max(1,this.viewport.clientWidth-12),h=Math.max(1,this.viewport.clientHeight-12);
    this.fit=Math.min(w/this.width,h/this.height);
    this.transform.style.width=`${this.width*this.fit}px`;this.transform.style.height=`${this.height*this.fit}px`;
    this.transform.style.transform=`translate(calc(-50% + ${this.pan.x}px),calc(-50% + ${this.pan.y}px)) scale(${this.zoom})`;
    this.onZoom?.(this.zoom*this.fit*(window.devicePixelRatio||1)*100);
    this.updateCropBox();
  }
  fitAll(){this.zoom=1;this.pan={x:0,y:0};this.layout();}
  actualSize(){if(this.cropping)return;this.zoom=clamp(1/(this.fit*(window.devicePixelRatio||1)),.1,60);this.pan={x:0,y:0};this.layout();}
  scale(factor){if(this.cropping)return;this.zoom=clamp(this.zoom*factor,.25,60);this.layout();}
  setCrop(crop,enabled){this.crop={...crop};this.cropping=enabled;this.cropBox.hidden=!enabled;if(enabled)this.fitAll();this.updateCropBox();}
  updateCropBox(){const c=this.crop;Object.assign(this.cropBox.style,{left:`${c.x*100}%`,top:`${c.y*100}%`,width:`${c.w*100}%`,height:`${c.h*100}%`});}
  pointerDown(e){
    if(e.target.closest('.crop-box')||this.cropping)return;
    this.viewport.setPointerCapture(e.pointerId);this.points.set(e.pointerId,{x:e.clientX,y:e.clientY});this.gestureBase();
  }
  gestureBase(){
    const p=[...this.points.values()];this.base={pan:{...this.pan},zoom:this.zoom};
    if(p.length===1)this.base.point=p[0];
    if(p.length>=2){this.base.distance=Math.hypot(p[1].x-p[0].x,p[1].y-p[0].y);this.base.center={x:(p[0].x+p[1].x)/2,y:(p[0].y+p[1].y)/2};}
  }
  pointerMove(e){
    if(!this.points.has(e.pointerId))return;
    this.points.set(e.pointerId,{x:e.clientX,y:e.clientY});const p=[...this.points.values()];
    if(p.length===1&&this.base.point){this.pan.x=this.base.pan.x+p[0].x-this.base.point.x;this.pan.y=this.base.pan.y+p[0].y-this.base.point.y;}
    if(p.length>=2&&this.base.distance){this.zoom=clamp(this.base.zoom*Math.hypot(p[1].x-p[0].x,p[1].y-p[0].y)/this.base.distance,.25,60);this.pan.x=this.base.pan.x+(p[0].x+p[1].x)/2-this.base.center.x;this.pan.y=this.base.pan.y+(p[0].y+p[1].y)/2-this.base.center.y;}
    this.layout();
  }
  pointerUp(e){this.points.delete(e.pointerId);this.gestureBase();}
  startCrop(e){
    if(!this.cropping)return;e.preventDefault();e.stopPropagation();
    this.cropBox.setPointerCapture(e.pointerId);const rect=this.transform.getBoundingClientRect();
    this.cropDrag={handle:e.target.dataset.handle||'move',x:e.clientX,y:e.clientY,rect,crop:{...this.crop}};
  }
  moveCrop(e){
    const d=this.cropDrag;if(!d)return;e.preventDefault();e.stopPropagation();
    const dx=(e.clientX-d.x)/d.rect.width,dy=(e.clientY-d.y)/d.rect.height,c={...d.crop};
    const minW=Math.min(.1,32/this.width),minH=Math.min(.1,32/this.height);
    if(d.handle==='move'){c.x=clamp(c.x+dx,0,1-c.w);c.y=clamp(c.y+dy,0,1-c.h);}
    else {
      let left=c.x,top=c.y,right=c.x+c.w,bottom=c.y+c.h;
      if(d.handle.includes('w'))left=clamp(left+dx,0,right-minW);
      if(d.handle.includes('e'))right=clamp(right+dx,left+minW,1);
      if(d.handle.includes('n'))top=clamp(top+dy,0,bottom-minH);
      if(d.handle.includes('s'))bottom=clamp(bottom+dy,top+minH,1);
      Object.assign(c,{x:left,y:top,w:right-left,h:bottom-top});
    }
    this.crop=c;this.updateCropBox();this.onCrop?.({...c});
  }
}
