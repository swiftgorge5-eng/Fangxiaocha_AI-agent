import '../src/app/location-picker.css';
import { installLocationPicker } from '../src/app/location-picker.ts';

installLocationPicker();
const picker = window.HomeSafeLocationPicker;
let finished = false;
function finish(result) {
  if (finished) return;
  finished = true;
  prompt('map:result', JSON.stringify(result));
}
const cancel = () => finish({cancel:true});
document.querySelector('#cancel').onclick = cancel;
document.addEventListener('close', cancel, true);

async function start() {
  const {mode, options} = JSON.parse(prompt('map:input', ''));
  if (mode === 'open') {
    picker.open({...options, onPick: place => finish({place})});
  } else if (mode === 'locate') {
    document.querySelector('#progress').textContent = '正在定位并查询附近小区…';
    const place = await picker.locate({requestTimeoutMs:15000});
    finish({place});
  } else if (mode === 'viewer') {
    await picker.openViewer(options);
  } else if (mode === 'search') {
    if (!await picker.openViewerByName(options.name, options.address, options.city))
      finish({missing:true});
  } else cancel();
}
start().catch(error => finish({error:true, denied:error?.code===1}));
