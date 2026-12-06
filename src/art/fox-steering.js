const TURN_RATE = 1.5;

export function steerFox(heading, desiredHeading, delta) {
  const difference = desiredHeading - heading;
  const error = Math.atan2(Math.sin(difference), Math.cos(difference));
  const limit = TURN_RATE * delta;
  return heading + Math.max(-limit, Math.min(limit, error));
}

export function foxArcOffset(out, heading, nextHeading, distance) {
  const halfTurn = (nextHeading - heading) * .5;
  const chordScale = Math.abs(halfTurn) > 1e-6 ? Math.sin(halfTurn) / halfTurn : 1;
  const middle = heading + halfTurn;
  return out.set(-Math.sin(middle) * distance * chordScale, 0, -Math.cos(middle) * distance * chordScale);
}
