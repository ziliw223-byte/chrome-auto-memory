export const FPS=30;
export const SHOTS={
 open:{from:0,duration:240},
 title1:{from:240,duration:90},
 l1:{from:330,duration:270},
 l4:{from:600,duration:210},
 title2:{from:810,duration:90},
 l5:{from:900,duration:180},
 l6:{from:1080,duration:180},
 l7:{from:1260,duration:150},
 title3:{from:1410,duration:90},
 management:{from:1500,duration:240},
 tools:{from:1740,duration:180},
 outro:{from:1920,duration:330},
} as const;
export const TOTAL=2250;
export const TITLES={
 title1:{line1:'从书单开始，',line2:'把下一步交接好。',accent:'下一步',label:'01 / 内容与投放'},
 title2:{line1:'让内容，',line2:'成为可用的素材。',accent:'素材',label:'02 / 视频 · 图文 · 文本'},
 title3:{line1:'每一项配置，',line2:'都有自己的位置。',accent:'位置',label:'03 / 管理与设置'},
};
// Fixed local assets, CC0 Freesound previews. Attack peaks measured in manifest.
const cue=(shot:keyof typeof SHOTS,at:number,file:string,gain:number,length:number,peak:number)=>({
 from:Math.round(SHOTS[shot].from+at-peak*FPS),duration:length,src:`audio/sfx/${file}`,volume:gain,
});
export const SFX=[
 cue('open',28,'fs-648387.mp3',14,14,.335),
 cue('open',90,'fs-812648.mp3',.16,55,.195),
 cue('open',140,'fs-470189.mp3',3,12,.145),
 cue('open',206,'fs-648387.mp3',13,14,.335),
 ...(['title1','title2','title3'] as const).map(s=>cue(s,12,'fs-470189.mp3',3,12,.145)),
 cue('l1',54,'fs-812648.mp3',.23,55,.195),
 cue('l1',74,'fs-648387.mp3',14,14,.335),
 cue('l1',88,'fs-470189.mp3',3,12,.145),
 cue('l4',38,'fs-648387.mp3',14,14,.335),
 cue('l5',20,'fs-812648.mp3',.15,55,.195),
 cue('l6',40,'fs-470189.mp3',3,12,.145),
 cue('l6',64,'fs-648387.mp3',14,14,.335),
 cue('l7',18,'fs-470189.mp3',3,12,.145),
 ...[0,60,120,180].map((o,i)=>cue('management',o+12,i%2?'fs-470189.mp3':'fs-648387.mp3',i%2?3:14,14,i%2?.145:.335)),
 cue('tools',25,'fs-812648.mp3',.16,55,.195),
 cue('outro',94,'fs-685256.mp3',.5,92,2.745),
 cue('outro',94,'fs-754564.mp3',.45,83,.605),
 cue('outro',126,'fs-462095.mp3',.15,85,.255),
];
