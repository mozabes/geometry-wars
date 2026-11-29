export type ModeId = 'survival' | 'unarmed' | 'blitz' | 'waveform';

export const MODES: { id: ModeId; name: string; desc: string }[] = [
  { id: 'survival', name: 'SURVIVAL', desc: 'endless escalation · bombs · weapon drops' },
  { id: 'unarmed', name: 'UNARMED', desc: 'no guns · fly through gates to detonate them · one life' },
  { id: 'blitz', name: 'BLITZ', desc: 'three minutes · infinite lives · weapons everywhere' },
  { id: 'waveform', name: 'WAVEFORM', desc: 'your song is the level · drop in any audio file' },
];
