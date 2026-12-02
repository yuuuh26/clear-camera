const KEY='clear-camera-settings-v1';
const FINISH_DEFAULT_VERSION=2;
const defaults={autoSave:true,captureFormat:'image/jpeg',finish:'text',finishDefaultVersion:FINISH_DEFAULT_VERSION,timer:0,grid:false,framing:'auto',soundQuiet:'unknown',soundPhoto:'unknown',photoAcknowledged:false};
export function readSettings() {
  try {
    const saved=JSON.parse(localStorage.getItem(KEY)||'{}');
    const settings={...defaults,...saved};
    // Apply the requested new default once to installations of v1.0.0 as well.
    // Later choices of "natural" remain the user's saved preference.
    if(saved.finishDefaultVersion!==FINISH_DEFAULT_VERSION)settings.finish=defaults.finish;
    settings.finishDefaultVersion=FINISH_DEFAULT_VERSION;
    settings.finish=['natural','text'].includes(settings.finish)?settings.finish:defaults.finish;
    settings.captureFormat=['image/jpeg','image/png'].includes(settings.captureFormat)?settings.captureFormat:defaults.captureFormat;
    if(!['auto','fill','sensor'].includes(settings.framing))settings.framing=defaults.framing;
    settings.timer=[0,1,2].includes(Number(settings.timer))?Number(settings.timer):0;
    return settings;
  }catch{return {...defaults};}
}
export function writeSettings(settings){try{localStorage.setItem(KEY,JSON.stringify(settings));return true;}catch{return false;}}
