import { readFileSync } from 'node:fs';

export const STUDIO_STYLE_PARTS = Object.freeze([
  'ui/styles/theme.css',
  'ui/styles/navigation.css',
  'ui/styles/settings-controls.css',
  'ui/styles/settings-layout.css',
  'ui/styles/translation.css',
  'ui/styles/tasks-and-scripts.css',
  'ui/styles/inspector.css',
  'ui/styles/activity.css',
  'ui/styles/responsive.css',
]);

export const STUDIO_SCRIPT_PARTS = Object.freeze([
  'ui/scripts/localization.js',
  'ui/scripts/settings-state.js',
  'ui/scripts/tabs.js',
  'ui/scripts/theme.js',
  'ui/scripts/notifications.js',
  'ui/scripts/update-and-chrome.js',
  'ui/scripts/settings-options.js',
  'ui/scripts/translation.js',
  'ui/scripts/settings-form.js',
  'ui/scripts/actions.js',
  'ui/scripts/live-tasks.js',
  'ui/scripts/scripts.js',
  'ui/scripts/inspector.js',
]);

const studioDir = new URL('../', import.meta.url);

function readPart(path) {
  return readFileSync(new URL(path, studioDir), 'utf8');
}

export function readStudioHtml() {
  return readPart('index.html')
    .replace(/^    \/\* __STUDIO_STYLES__ \*\/\r?\n/m, () => STUDIO_STYLE_PARTS.map(readPart).join(''))
    .replace(/^    \/\* __STUDIO_SCRIPTS__ \*\/\r?\n/m, () => STUDIO_SCRIPT_PARTS.map(readPart).join(''));
}
