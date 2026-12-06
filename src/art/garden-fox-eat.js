import { Box3, MathUtils, Vector3 } from 'three';

export const GARDEN_EAT_DURATION = 2.5;
const ease = (time, a, b) => MathUtils.smootherstep(time, a, b);
const pulse = (time, start, peak, end) =>
  ease(time, start, peak) * (1 - ease(time, peak, end));

export function createGardenEatAnimation(reducedMotion) {
  const bounds = new Box3();
  const mouth = new Vector3();
  const approach = new Vector3();
  const neck = new Vector3();
  const reachDirection = new Vector3();
  const pose = { headTarget:new Vector3(), weight:1 };
  let neckBase;

  function prepare(entry, standingPoint, actor) {
    const neckJoint = actor.getObjectByName('tripoHead_0');
    const rim = entry.holder.getObjectByName('Rolled_rim');
    let nearRim = .049;
    if (rim) {
      bounds.setFromObject(rim);
      bounds.getCenter(mouth);
      mouth.y = bounds.max.y;
      const radius = .25 * (bounds.max.x - bounds.min.x + bounds.max.z - bounds.min.z);
      nearRim = radius * .92;
    } else {
      mouth.copy(entry.anchor);
      mouth.y += .12;
    }
    approach.subVectors(standingPoint, mouth).setY(0).normalize();
    mouth.addScaledVector(approach, nearRim);
    neckBase = neckJoint;
  }

  function sample(time) {
    // The sniff leads. The forequarters take weight afterwards, while
    // the existing leg IK keeps the paws planted on the seat.
    const ready = ease(time,.02,.43);
    const load = ease(time,.19,.82) * (1 - ease(time,1.85,2.46));
    const reach = ease(time,.26,1.03) * (1 - ease(time,1.92,2.42));
    const hold = ease(time,.64,.99) * (1 - ease(time,1.54,1.84));
    const sniff = pulse(time,.09,.20,.38);
    const firstSip = pulse(time,.97,1.08,1.24);
    const secondSip = .66 * pulse(time,1.24,1.39,1.55);
    const chew = .76 * pulse(time,1.70,1.82,1.92) + pulse(time,1.91,2.00,2.13);
    const swallow = pulse(time,2.05,2.17,2.35);
    const detail = reducedMotion ? .52 : 1;
    const drink = firstSip + secondSip;

    // headTarget is the occiput, not the visible lip. The mesh's forward
    // muzzle offset and the contact pitch leave the lip at the near rim.
    pose.headTarget.copy(mouth).addScaledVector(approach,.118);
    pose.headTarget.y += .122 - detail*.004*drink;
    if (neckBase) {
      neckBase.getWorldPosition(neck);
      reachDirection.subVectors(pose.headTarget, neck).setY(0);
      const ahead = Math.max(.036, -reachDirection.dot(approach));
      const foodAngle = Math.atan2(pose.headTarget.y - neck.y, ahead) + .09;
      // The neck solver is constant-length. Guide its direction around a
      // continuous arc, so the fox can lower its head smoothly without flipping
      // as the target passes below shoulder height.
      const dip = ease(time,.35,1.02) * (1 - .60*ease(time,1.54,1.78)) * (1 - ease(time,2.01,2.41));
      const angle = MathUtils.lerp(1.20,foodAngle,dip) - detail*.06*sniff + detail*.05*swallow;
      pose.headTarget.copy(neck).addScaledVector(approach, -.107*Math.cos(angle));
      pose.headTarget.y += .107*Math.sin(angle);
    }
    pose.headWeight = reach;
    pose.headReach = 0;
    pose.dropF = .27*load;
    pose.dropH = .11 * ease(time,.31,1.00) * (1 - ease(time,1.75,2.47));
    pose.fwd = -.104*load;
    pose.headPitch = .22*ready*(1 - ease(time,1.8,2.5)) + .332*hold + detail*(.032*drink + .081*chew - .055*swallow);
    pose.headRoll = detail*(.020*sniff - .031*chew);
    pose.headOmega = 1.85;
    pose.gaitWeight = ease(time,.04,.52) * (1 - ease(time,2.28,2.50));
    pose.weight = 1 - ease(time,2.45,GARDEN_EAT_DURATION);
    return pose;
  }

  return { prepare, sample };
}
