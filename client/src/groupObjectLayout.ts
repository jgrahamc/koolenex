import type { ComObjectWithDevice } from '../../shared/types.ts';

// A leading "Channel D - ..." in the object name identifies the actual
// port. The ETS dynamic tree can instead label a switch object with a
// shutter-pair heading (e.g. "Shutter Actuator C+D"). Prefer the explicit
// object port; don't derive a physical port from a generic group name.
const channelPrefix =
  /^(\s*Channel\s+)([A-Z]\d*|\d+[A-Z]?)(?=\s*(?:[-:–—.]|$))/i;

function displayPort(port: string): string {
  const upper = port.toUpperCase();
  return /^[A-Z]$/.test(upper) ? upper.charCodeAt(0) - 64 + upper : port;
}

export function displayObjectName(name: string | null | undefined): string {
  return (name || '').replace(
    channelPrefix,
    (_, prefix: string, port: string) => prefix + displayPort(port),
  );
}

export function displayChannel(channel: string | null | undefined): string {
  const label = channel?.trim() || '';
  if (/\d\s+[A-Z]$/.test(label)) return label;
  return label.replace(
    /(^|\s)([A-Z])$/,
    (_, prefix: string, letter: string) => prefix + displayPort(letter),
  );
}

export function objectChannel(object: ComObjectWithDevice): string {
  const match =
    channelPrefix.exec(object.name || '') ||
    channelPrefix.exec(object.function_text || '');
  if (match?.[2]) return 'Channel ' + displayPort(match[2]);
  return displayChannel(object.channel);
}

export function groupObjectsByChannel(objects: ComObjectWithDevice[]) {
  const groups = new Map<string, ComObjectWithDevice[]>();
  for (const object of objects) {
    const channel = objectChannel(object);
    const group = groups.get(channel);
    if (group) group.push(object);
    else groups.set(channel, [object]);
  }
  return Array.from(groups, ([channel, objects]) => ({ channel, objects }));
}
