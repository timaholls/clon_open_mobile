// Библиотека звонков целиком. Грузит её только lk.native.tsx и только по надобности (getLk): это 1,4 МБ
// кода и модуль WebRTC (кодеки, графика, звук) — при каждом запуске приложения они ни к чему.
//
// import, а не require: Metro по require отдал бы UMD-сборку, а @livekit/react-native берёт ESM —
// две копии, и его instanceof RemoteVideoTrack не узнал бы наши треки.
import * as LK from 'livekit-client';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const rn: typeof import('@livekit/react-native') = require('@livekit/react-native');
// ставит WebRTC и полифилы в глобальную область — до первой комнаты
rn.registerGlobals();

export { LK, rn };
