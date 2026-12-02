/**
 * Shared Action & Block UI Text/Presentation Builders.
 * Used by both Solo (`matchController.js`) and Online Server (`multiplayerEngine.js`)
 * so banners, center callouts, pod tags, prompts, and match logs never drift out of sync.
 */

import { ROLES } from '../config/roles.js';

/**
 * Build consistent callout, top banner, seat pill, target badge, log line, and reaction prompts
 * for any declared turn action.
 */
export function buildActionPresentation(actionType, actor, target = null) {
  const aName = actor.name;
  const tName = target ? target.name : '';

  switch (actionType) {
    case 'INCOME':
      return {
        callout: { actorId: actor.id, icon: '🪙', title: 'Income +1', detail: `${aName} +1 coin`, tone: 'income' },
        banner: { icon: '🪙', phase: 'SAFE', main: `${aName} → Income +1`, sub: 'Safe action', tone: 'income' },
        podText: '🪙 Income +1',
        logText: `${aName} takes Income (+1 coin).`
      };

    case 'RAID':
      return {
        callout: { actorId: actor.id, icon: '⚔️', title: 'RAID -7', detail: `${aName} → ${tName}`, tone: 'raid' },
        banner: { icon: '⚔️', phase: 'RAID', main: `${aName} → RAID → ${tName}`, sub: '-7 🪙 • Unblockable', tone: 'raid' },
        podText: `⚔️ RAID → ${tName}`,
        targetLabel: 'RAID',
        logText: `${aName} launches a RAID (-7 coins) on ${tName}!`
      };

    case 'FOREIGN_AID':
      return {
        callout: { actorId: actor.id, icon: '📜', title: 'Foreign Aid +2', detail: `${aName} +2 coins`, tone: 'aid' },
        banner: { icon: '📜', phase: 'BLOCK?', main: `${aName} → Foreign Aid +2`, sub: 'Baron can block', tone: 'aid' },
        podText: '📜 Aid +2',
        promptText: `${aName} → Foreign Aid +2`,
        logText: `${aName} requests Foreign Aid (+2 coins).`
      };

    case 'TAX':
      return {
        callout: { actorId: actor.id, icon: '🎩', title: 'Tax +3', detail: `${aName} (Baron)`, tone: 'tax' },
        banner: { icon: '🎩', phase: 'CHALLENGE?', main: `${aName} → Tax +3`, sub: 'Claims Baron', tone: 'tax' },
        podText: '🎩 Tax +3',
        promptText: `${aName} → Tax +3 (Baron)`,
        logText: `${aName} claims BARON for Tax (+3 coins).`
      };

    case 'EXCHANGE':
      return {
        callout: { actorId: actor.id, icon: '✨', title: 'Exchange', detail: `${aName} (Magician)`, tone: 'exchange' },
        banner: { icon: '✨', phase: 'CHALLENGE?', main: `${aName} → Exchange`, sub: 'Claims Magician', tone: 'exchange' },
        podText: '✨ Exchange',
        promptText: `${aName} → Exchange (Magician)`,
        logText: `${aName} claims MAGICIAN to Exchange cards.`
      };

    case 'STEAL':
      return {
        callout: { actorId: actor.id, icon: '🎭', title: 'Steal +2', detail: `${aName} → ${tName} (Bandits)`, tone: 'steal' },
        banner: { icon: '🎭', phase: '1/2 CHALLENGE?', main: `${aName} → Steal → ${tName}`, sub: 'Claims Bandits', tone: 'steal' },
        podText: `🎭 Steal → ${tName}`,
        targetLabel: 'Steal',
        logText: `${aName} claims BANDITS to Steal from ${tName}.`,
        reactionConfig: {
          claimedRole: 'BANDITS',
          challengeLabel: 'Steal +2',
          blockRoles: ['BANDITS', 'MAGICIAN'],
          blockContextText: 'Block Steal',
          promptForChallenge: isTarget =>
            isTarget
              ? `1/2: ${aName} → Steal YOU (Bandits) • Block next`
              : `1/2: ${aName} → Steal ${tName} (Bandits)`,
          blockPrompt: `2/2: ${aName} steals YOU — Block?`,
          blockBannerSub: `${tName}: Block (Bandits/Magician)?`
        }
      };

    case 'ASSASSINATE':
      return {
        callout: { actorId: actor.id, icon: '🗡️', title: 'Assassinate -3', detail: `${aName} → ${tName} (Shadow)`, tone: 'assassinate' },
        banner: { icon: '🗡️', phase: '1/2 CHALLENGE?', main: `${aName} → Kill → ${tName}`, sub: '-3 🪙 • Claims Shadow', tone: 'assassinate' },
        podText: `🗡️ Kill → ${tName}`,
        targetLabel: 'Kill!',
        logText: `${aName} pays 3 coins & claims SHADOW to Assassinate ${tName}!`,
        reactionConfig: {
          claimedRole: 'SHADOW',
          challengeLabel: 'Assassinate -3',
          blockRoles: ['COUNTESS'],
          blockContextText: 'Block Assassinate',
          promptForChallenge: isTarget =>
            isTarget
              ? `1/2: ${aName} → Kill YOU (Shadow) • Block next`
              : `1/2: ${aName} → Kill ${tName} (Shadow)`,
          blockPrompt: `2/2: ${aName} kills YOU — Block Countess?`,
          blockBannerSub: `${tName}: Block (Countess)?`
        }
      };

    default:
      throw new Error(`Unknown action type: ${actionType}`);
  }
}

/**
 * Build callout, banner, badge, log line, and challenge prompt when a player declares a Block.
 */
export function buildBlockPresentation(blocker, blockRole, blockContextText, originalActor) {
  const roleName = ROLES[blockRole].name;
  const blockedActionName = blockContextText.replace(/^Block\s+/i, '');

  return {
    callout: {
      actorId: blocker.id,
      icon: '🛡️',
      title: `Block (${roleName})`,
      detail: `${blocker.name} blocks ${originalActor.name} (${blockedActionName})`,
      tone: 'block'
    },
    podText: `🛡️ Block (${roleName})`,
    banner: {
      icon: '🛡️',
      phase: 'BLOCK',
      main: `${blocker.name} blocks ${originalActor.name}`,
      sub: `Claims ${roleName} • Challenge?`,
      tone: 'block'
    },
    logText: `${blocker.name} claims ${roleName} to ${blockContextText} against ${originalActor.name}.`,
    promptText: `${blocker.name} blocks ${originalActor.name} (${roleName})`
  };
}
