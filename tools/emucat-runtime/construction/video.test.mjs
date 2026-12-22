import assert from 'node:assert/strict';
import { test } from 'node:test';
import Videox86 from '../../../machines/pcx86/modules/v2/video.js';

function visibleSpans(properties, card) {
  const spans = [];
  const video = Object.assign(Object.create(Videox86.prototype), {
    canvasScreen: {},
    flags: { powered: true },
    cardActive: card,
    aCellCache: [],
    cBlinks: -1,
    cUpdates: 0,
    bus: { cleanMemory() {} },
    updateScreenCells(addrBuffer, start, bytes) {
      spans.push([addrBuffer, start, bytes]);
      return 0;
    },
  }, properties);
  assert.equal(video.updateScreen(), true);
  return spans;
}

test('legacy VGA hybrid scanout wraps at the synthetic A0000h base, not its mapped aperture', () => {
  const card = { nCard: Videox86.CARD.VGA, regATCIndx: 0x20, regSEQData: [], regCRTData: [], offStart: 0x2000 };
  assert.deepEqual(visibleSpans({
    cardEGA: card,
    nCard: card.nCard,
    nMode: Videox86.MODE.VGA_320X200P,
    addrBuffer: 0xb8000,
    sizeBuffer: 0x8000,
    cbScreen: 0xfa00,
    nCols: 320,
    nCells: 64000,
  }, card), [[0xa0000, 0xa2000, 0xe000], [0xa0000, 0xa0000, 0x1a00]]);
});

test('OGC text wraps inside the selected display page while retaining the physical aperture base', () => {
  const card = { nCard: Videox86.CARD.M24_OGC, regMode: 0x29, regOGC: 8, offStart: 0x1f00 };
  assert.deepEqual(visibleSpans({
    nCard: card.nCard,
    nCardFont: card.nCard,
    nMode: Videox86.MODE.CGA_80X25,
    addrBuffer: 0xb8000,
    sizeBuffer: 0x8000,
    cbScreen: 4000,
    nCols: 80,
    nCells: 2000,
  }, card), [[0xb8000, 0xbfe00, 512], [0xb8000, 0xbc000, 3488]]);
});
