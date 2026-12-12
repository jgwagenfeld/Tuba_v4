import assert from 'node:assert/strict';
import test from 'node:test';
import { createDisplayPaletteController } from '../src/app/displayPaletteController.js';

test('committing deformation scaling exits preview and refreshes the layer readout', () => {
  const elements = [];
  const document = { createElement() {
    const element = { dataset: {}, listeners: {}, setAttribute() {}, append() {},
      addEventListener(name, callback) { this.listeners[name] = callback; } };
    elements.push(element);
    return element;
  } };
  let active = false;
  let renderedScale = 38;
  const state = { scale: 38 };
  const viewport = { setDeformationInteraction(value) { const changed = active !== value; active = value; return changed; },
    renderDeformation() { return active; } };
  const controller = createDisplayPaletteController({
    dom: {},
    document,
    getState: () => state,
    getVisualDeformationDisplayScale: s => s.scale,
    dispatch: action => { state.scale = Number(action.scale); },
    getViewportRenderer: () => viewport,
    renderCanvas: () => {},
    render: () => { renderedScale = state.scale; },
    animateButton: () => ({})
  });
  controller.deformationControl();
  const input = elements.find(element => element.type === 'range');
  input.listeners.pointerdown();
  input.value = '10';
  input.listeners.input();
  input.listeners.change?.();
  input.listeners.pointerup();
  assert.equal(active, false);
  assert.equal(renderedScale, 10, 'The layer readout must match the committed slider scale');
  input.value = '20';
  input.listeners.input();
  input.listeners.change?.();
  assert.equal(renderedScale, 20, 'Keyboard changes must refresh the layer readout too');
});
