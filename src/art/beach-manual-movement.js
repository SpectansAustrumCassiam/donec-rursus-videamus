import { MathUtils, Vector3 } from 'three';
import { foxArcOffset, steerFox } from './fox-steering.js';

const substeps = 5;
const maximumDelta = .05;
const minimumTravel = .00001;
const acceleration = 8.5;
const braking = 11;
const headingOf = ({ x, z }) => Math.atan2(-x, -z);

// Check the head and tail at the heading reached along each part of the move.
export function createBeachManualMovement(ground, contact) {
  const probe = new Vector3(), arc = new Vector3();
  const remaining = new Vector3(), normal = new Vector3();
  const candidateNormal = new Vector3(), heldNormal = new Vector3();
  const tangent = new Vector3();
  let speed = 0;
  let slideSide = -1;
  let detourHeading = null;

  function sweep(position, heading, next, distance, hit, offset) {
    const blockedAt = (fraction, collisionNormal) => {
      const turn = MathUtils.lerp(heading, next, fraction);
      probe.copy(position);
      if (offset) probe.addScaledVector(offset, fraction);
      else probe.add(foxArcOffset(arc, heading, turn, distance * fraction));
      return contact(probe, turn, collisionNormal);
    };

    let safe = 0, blocked = .5;
    if (!blockedAt(blocked, hit)) {
      safe = .5;
      blocked = 1;
      if (!blockedAt(blocked, hit)) return 1;
    }
    for (let i = 0; i < 7; i++) {
      const middle = (safe + blocked) * .5;
      if (blockedAt(middle, candidateNormal)) {
        blocked = middle;
        hit.copy(candidateNormal);
      } else {
        safe = middle;
      }
    }
    return safe;
  }

  function slide(position, heading, seconds, steering) {
    let traveled = 0;
    for (let i = 0; i < 3; i++) {
      const budget = remaining.length();
      if (budget < minimumTravel) break;

      const inward = remaining.dot(normal);
      if (inward < 0) remaining.addScaledVector(normal, -inward);
      tangent.set(-normal.z, 0, normal.x);
      const along = remaining.dot(tangent);
      if (Math.abs(along) > .18 * budget) {
        slideSide = Math.sign(along);
      } else if (i === 0 && steering && inward < .14 * budget) {
        // A head-on push has no tangent component. Keep the same escape side
        // while it is open, using only the leftover distance from this step.
        if (contact(probe.copy(position).addScaledVector(tangent, .45 * slideSide), heading, candidateNormal)
            && !contact(probe.copy(position).addScaledVector(tangent, -.45 * slideSide), heading, candidateNormal)) {
          slideSide = -slideSide;
        }
        remaining.copy(tangent).multiplyScalar(budget * .66 * slideSide);
      }

      // Keep a little clearance to turn the capsule off the tangent. Exactly
      // grazing the contact plane can otherwise stall both the head and tail.
      if (steering) {
        const outward = budget * .18 - remaining.dot(normal);
        if (outward > 0) remaining.addScaledVector(normal, outward).clampLength(0, budget);
      }
      const length = remaining.length();
      if (length < minimumTravel) break;
      if (steering) detourHeading = headingOf(remaining);
      let next = steering ? steerFox(heading, detourHeading, seconds) : heading;
      let fraction = sweep(position, heading, next, length, normal, remaining);
      if (fraction < 1 && next !== heading) {
        // Translation can make room for the tail when turning now would hit.
        const held = sweep(position, heading, heading, length, heldNormal, remaining);
        if (held > fraction) {
          fraction = held;
          next = heading;
          normal.copy(heldNormal);
        }
      }

      position.addScaledVector(remaining, fraction);
      heading = MathUtils.lerp(heading, next, fraction);
      traveled += length * fraction;
      if (fraction === 1) break;
      remaining.multiplyScalar(1 - fraction);
      seconds *= 1 - fraction;
    }
    return { heading, traveled };
  }

  function moveManual(position, direction, heading, maxSpeed, delta) {
    const dt = MathUtils.clamp(delta, 0, maximumDelta) / substeps;
    const targetSpeed = Math.min(Math.hypot(direction.x, direction.z), 1) * maxSpeed;
    const steering = targetSpeed > .01;
    const desiredHeading = steering ? headingOf(direction) : heading;
    const response = 1 - Math.exp(-(steering ? acceleration : braking) * dt);
    let traveled = 0;

    for (let i = 0; dt > 0 && i < substeps; i++) {
      speed = MathUtils.lerp(speed, targetSpeed, response);
      if (!steering && speed < .01) {
        speed = 0;
        position.y = ground(position.x, position.z);
        break;
      }
      const distance = speed * dt;
      if (!steering) detourHeading = null;
      if (detourHeading !== null) {
        // Wait until there is room for the capsule to come off the tangent.
        const previewTime = .15;
        const requested = steerFox(heading, desiredHeading, previewTime);
        const lookAhead = foxArcOffset(arc, heading, requested, speed * previewTime);
        if (!contact(probe.copy(position).add(lookAhead), requested, candidateNormal)) detourHeading = null;
      }
      const next = steerFox(heading, detourHeading ?? desiredHeading, dt);
      const fraction = sweep(position, heading, next, distance, normal);
      const safeHeading = MathUtils.lerp(heading, next, fraction);
      position.add(foxArcOffset(arc, heading, safeHeading, distance * fraction));
      heading = safeHeading;
      traveled += distance * fraction;

      if (fraction < 1) {
        foxArcOffset(remaining, heading, next, distance * (1 - fraction));
        const sliding = slide(position, heading, dt * (1 - fraction), steering);
        heading = sliding.heading;
        traveled += sliding.traveled;
      }
      position.y = ground(position.x, position.z);
    }
    return { heading, speed: traveled / Math.max(delta, .001) };
  }

  function resetManual() {
    speed = 0;
    slideSide = -1;
    detourHeading = null;
  }

  return { moveManual, resetManual };
}
