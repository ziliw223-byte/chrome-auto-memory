import React from 'react';
import {registerRoot,Composition} from 'remotion';
import {Film} from './Film';
import {TOTAL,FPS} from './timeline';
registerRoot(()=>React.createElement(Composition,{id:'PanelInkPress',component:Film,durationInFrames:TOTAL,fps:FPS,width:1920,height:1080}));
