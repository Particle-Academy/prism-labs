// Made-up links and a made-up code. No log may contain them; signin.mjs looks for MARK in what a failing run printed.
export const MARK = 'MADEUP';
export const OPENER = `https://claude.ai/oauth/authorize?${MARK}openeraaaaaaaaaaaaaaaaaaaaaaaa`;
export const PRINTED = `https://claude.ai/oauth/authorize?${MARK}printedbbbbbbbbbbbbbbbbbbbbbbb`;
export const WRONG = `https://claude.ai.example.com/oauth/authorize?${MARK}wrongccccccccccccccccccccccc`;
export const CODE = `${MARK}code#${MARK}state`;
