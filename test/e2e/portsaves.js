// PC port saves between two Cartridges (0.9.101, owner: "make sure of save syncs as well between different instances").
// Device one has Longshot and Triforce installed (the record Cartridge writes after an install; downloads can't run in
// CI's container) with a save each in their own folders. Cartridge Save Sync sends each to RomM under the Switch 2
// Ocarina of Time in its own slot; while a port's game is open (its bin/longshot running) its saves are left alone.
// Device two, the same ports and no saves, gets both back byte for byte, each in its own port's folder, never mixed.
// Syncthing gets one folder per port, the same id on both devices.
//   npx vite build && xvfb-run -a node test/e2e/portsaves.js
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const mock = require('./mockRomm');
const { launch, put } = require('./homes');

const results = [];
const check = (name, ok, detail = '') => { results.push({ ok: !!ok }); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ' · ' + detail : ''}`); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const GAMES = [{ id: 990, plat: [320, 'switch-2', 'Nintendo Switch 2'], name: 'The Legend of Zelda: Ocarina of Time', files: [['oot.nup', Buffer.alloc(3000, 3)]] }];
const LS = Buffer.from(Array.from({ length: 4096 }, (_, i) => (i * 7) & 255)), TF = Buffer.from(Array.from({ length: 4096 }, (_, i) => (i * 11 + 3) & 255));
const SAVE = { longshot: '.local/share/longshot/save/zelda_0.sav', triforce: '.local/share/triforce/user/save/zelda_0.sav' };
const PORT = { longshot: ['Longshot', 'Longshot.AppImage', 'nightly-763-0e32bc10'], triforce: ['Triforce', 'Triforce.AppImage', 'v0.7.0'] };
// a port installed as Cartridge leaves it: its folder under Emulation/recomp/ns2, its program, the record
const installed = (home) => {
  const rec = {};
  for (const [id, [name, prog, tag]] of Object.entries(PORT)) {
    const dir = path.join(home, 'Emulation/recomp/ns2', name);
    put(path.join(dir, prog), '#!/bin/sh\n', 0o755);
    put(path.join(dir, 'game/image.bin'), Buffer.alloc(64)); put(path.join(dir, 'game/bin', id), '#!/bin/sh\nsleep 30\n', 0o755);
    rec[id] = { id, repo: '', dir, program: path.join(dir, prog), kind: 'linux', build: 'linux', tag, date: '', files: [], channel: 'stable', at: Date.now(), asset: prog };
  }
  put(path.join(home, '.config/Cartridge/recomp-installs.json'), JSON.stringify(rec));
};
const doneSync = async (call) => { for (let i = 0; i < 60; i++) { const s = await call('savesync:status'); if (!s.busy && s.last) return s; await wait(1000); } return call('savesync:status'); };
async function device(srv, withSaves) {
  const t = await launch('none', srv, { prep: (h) => { installed(h); if (withSaves) { put(path.join(h, SAVE.longshot), LS); put(path.join(h, SAVE.triforce), TF); } } });
  const call = (ch, a) => t.call(ch, a).catch((e) => ({ error: String(e.message).split('\n')[0].replace(/^.*?Error: /, '') }));
  await wait(3000);
  return { t, call };
}

(async () => {
  const srv = await mock.start({ games: 2, extra: { games: GAMES } });
  let { t, call } = await device(srv, true); // eslint-disable-line prefer-const
  try {
    const st0 = await call('syncsaves:state');
    const ids = (st0.roots || []).filter((r) => /port-(longshot|triforce)$/.test(r.id)).map((r) => [r.id.replace(/^.*port-/, 'port-'), r.path.replace(t.home, '~')]);
    check('Syncthing: one folder per port, at its own save place', ids.length === 2 && ids.some(([i, p]) => i === 'port-longshot' && p === '~/.local/share/longshot') && ids.some(([i, p]) => i === 'port-triforce' && p === '~/.local/share/triforce/user'), JSON.stringify(ids));
    // the game open: Longshot's saves are left alone this time
    const game = spawn(path.join(t.home, 'Emulation/recomp/ns2/Longshot/game/bin/longshot'), [], { cwd: path.join(t.home, 'Emulation/recomp/ns2/Longshot/game'), stdio: 'ignore' });
    await wait(500);
    await call('savesync:set', { on: true });
    let st = await doneSync(call);
    const busy = (st.last?.items || []).find((r) => /longshot/.test(r.key || ''));
    const sentTf = srv.saves.filter((x) => x.rom_id === 990);
    check('while Longshot is open its saves are left alone (Triforce\'s still go)', busy?.result === 'busy' && sentTf.length === 1, `${JSON.stringify(busy)} · ${sentTf.length} in RomM`);
    game.kill(); await wait(500);
    await call('savesync:run', {});
    st = await doneSync(call);
    const sent = srv.saves.filter((x) => x.rom_id === 990);
    const slots = [...new Set(sent.map((x) => x.slot || x.file_name))];
    check('both ports\' saves in RomM under the game, each in its own slot', sent.length === 2 && slots.length === 2 && slots.some((s) => /longshot/.test(s)) && slots.some((s) => /triforce/.test(s)), JSON.stringify(slots));
    check('device one: no script errors', !t.errors.length, t.errors.slice(0, 3).join(' | '));
  } catch (e) { check('device one finished', false, e.message); }
  await t.close();
  ({ t, call } = await device(srv, false));
  try {
    await call('savesync:set', { on: true });
    await doneSync(call);
    const got = (f) => { try { return fs.readFileSync(path.join(t.home, f)); } catch { return null; } };
    check('device two: Longshot\'s save back in Longshot\'s folder, same bytes', got(SAVE.longshot)?.equals(LS), got(SAVE.longshot) ? `${got(SAVE.longshot).length} bytes` : 'missing');
    check('device two: Triforce\'s save back in Triforce\'s folder, same bytes', got(SAVE.triforce)?.equals(TF), got(SAVE.triforce) ? `${got(SAVE.triforce).length} bytes` : 'missing');
    check('device two: never mixed (each folder holds only its own)', !got(SAVE.longshot)?.equals(TF) && !got(SAVE.triforce)?.equals(LS));
    const st2 = await call('syncsaves:state');
    check('device two: the same Syncthing folder ids', ['port-longshot', 'port-triforce'].every((i) => (st2.roots || []).some((r) => r.id.endsWith(i))));
    check('device two: no script errors', !t.errors.length, t.errors.slice(0, 3).join(' | '));
  } catch (e) { check('device two finished', false, e.message); }
  await t.close(); await srv.close();
  const bad = results.filter((r) => !r.ok).length;
  console.log(`== port saves: ${results.length - bad} passed, ${bad} failed`);
  process.exit(bad ? 1 : 0);
})();
