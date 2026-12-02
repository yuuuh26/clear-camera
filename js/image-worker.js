import {adjustPixels} from './pixels.js';
self.onmessage = ({data:message}) => {
  try {
    const pixels = adjustPixels(new Uint8ClampedArray(message.buffer),message.width,message.height,message.settings);
    self.postMessage({id:message.id,buffer:pixels.buffer},[pixels.buffer]);
  } catch (error) { self.postMessage({id:message.id,error:error.message}); }
};
