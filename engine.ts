import { 
  GameState, 
  FighterState, 
  InputState, 
  Hitbox, 
  ATTACKS, 
  GAME_CONFIG,
  HitSpark,
  BlockSpark 
} from './types';

let hitboxIdCounter = 0;
let sparkIdCounter = 0;

export function createInitialState(): GameState {
  return {
    roundActive: true,
    hitstop: 0,
    winner: null,
    hitboxes: [],
    hitSparks: [],
    blockSparks: [],
    fighter1: createFighter(1, 200),
    fighter2: createFighter(2, 700),
  };
}

function createFighter(id: 1 | 2, x: number): FighterState {
  return {
    id,
    x,
    y: GAME_CONFIG.groundY,
    velocityX: 0,
    velocityY: 0,
    facing: id === 1 ? 1 : -1,
    health: 100,
    maxHealth: 100,
    state: 'idle',
    attackCooldown: 0,
    attackLock: false,
    hitstun: 0,
    blocking: false,
    coyoteTimer: 0,
    jumpBufferTimer: 0,
    currentAttack: null,
    attackTimer: 0,
  };
}

export function updateGame(state: GameState, input1: InputState, input2: InputState, dt: number): GameState {
  let newState = { ...state };

  // Update hitstop
  if (newState.hitstop > 0) {
    newState.hitstop -= dt;
    if (newState.hitstop < 0) newState.hitstop = 0;
    // During hitstop, only update visual effects
    newState.hitSparks = updateHitSparks(newState.hitSparks, dt);
    newState.blockSparks = updateBlockSparks(newState.blockSparks, dt);
    return newState;
  }

  if (!newState.roundActive) {
    return newState;
  }

  // Update fighters
  newState.fighter1 = updateFighter(newState.fighter1, input1, dt, newState);
  newState.fighter2 = updateFighter(newState.fighter2, input2, dt, newState);

  // Auto-face opponent
  if (newState.fighter1.state !== 'attack' && newState.fighter1.state !== 'hit') {
    newState.fighter1.facing = newState.fighter1.x < newState.fighter2.x ? 1 : -1;
  }
  if (newState.fighter2.state !== 'attack' && newState.fighter2.state !== 'hit') {
    newState.fighter2.facing = newState.fighter2.x < newState.fighter1.x ? 1 : -1;
  }

  // Update hitboxes
  newState.hitboxes = updateHitboxes(newState.hitboxes, dt);

  // Check collisions
  const collisionResult = checkHitboxCollisions(newState);
  newState = collisionResult;

  // Update effects
  newState.hitSparks = updateHitSparks(newState.hitSparks, dt);
  newState.blockSparks = updateBlockSparks(newState.blockSparks, dt);

  // Check KO
  if (newState.fighter1.health <= 0 && newState.fighter1.state !== 'ko') {
    newState.fighter1.health = 0;
    newState.fighter1.state = 'ko';
    newState.roundActive = false;
    newState.winner = 2;
  }
  if (newState.fighter2.health <= 0 && newState.fighter2.state !== 'ko') {
    newState.fighter2.health = 0;
    newState.fighter2.state = 'ko';
    newState.roundActive = false;
    newState.winner = 1;
  }

  return newState;
}

function updateFighter(fighter: FighterState, input: InputState, dt: number, gameState: GameState): FighterState {
  let f = { ...fighter };

  // Update timers
  if (f.attackCooldown > 0) {
    f.attackCooldown -= dt;
    if (f.attackCooldown <= 0) {
      f.attackCooldown = 0;
      f.attackLock = false;
    }
  }

  if (f.hitstun > 0) {
    f.hitstun -= dt;
    if (f.hitstun <= 0) {
      f.hitstun = 0;
      if (isOnGround(f)) {
        f.state = 'idle';
      } else {
        f.state = 'fall';
      }
    }
  }

  if (f.attackTimer > 0) {
    f.attackTimer -= dt;
    if (f.attackTimer <= 0) {
      f.attackTimer = 0;
      f.currentAttack = null;
    }
  }

  if (f.state === 'ko') {
    f = applyPhysics(f, dt);
    return f;
  }

  if (f.state === 'hit') {
    f = applyPhysics(f, dt);
    return f;
  }

  // Handle blocking (already returned if state is 'hit' or 'ko')
  f.blocking = input.block && isOnGround(f) && f.state !== 'attack';
  if (f.blocking && f.state !== 'attack') {
    f.state = 'block';
    f.velocityX = 0; // Can't move while blocking
  }

  // Coyote time
  if (isOnGround(f)) {
    f.coyoteTimer = GAME_CONFIG.coyoteTime;
  } else {
    f.coyoteTimer -= dt;
  }

  // Jump buffer
  if (input.jump) {
    f.jumpBufferTimer = GAME_CONFIG.jumpBuffer;
  } else {
    f.jumpBufferTimer -= dt;
  }

  // Execute jump (can't jump while blocking)
  if (f.jumpBufferTimer > 0 && f.coyoteTimer > 0 && !f.attackLock && !f.blocking) {
    f.velocityY = GAME_CONFIG.jumpSpeed;
    f.jumpBufferTimer = 0;
    f.coyoteTimer = 0;
    f.state = 'jump';
  }

  // Movement input (can't move while blocking or attacking)
  let moveDir = 0;
  if (!f.attackLock && f.hitstun <= 0 && !f.blocking) {
    if (input.left) moveDir = -1;
    if (input.right) moveDir = 1;
  }

  // Apply movement
  if (!f.attackLock && f.hitstun <= 0 && !f.blocking) {
    if (moveDir !== 0) {
      f.velocityX += GAME_CONFIG.walkAccel * dt * moveDir;
      f.velocityX = Math.max(-GAME_CONFIG.walkMaxSpeed, Math.min(GAME_CONFIG.walkMaxSpeed, f.velocityX));
    } else {
      // Deceleration
      if (f.velocityX > 0) {
        f.velocityX -= GAME_CONFIG.walkDecel * dt;
        if (f.velocityX < 0) f.velocityX = 0;
      } else if (f.velocityX < 0) {
        f.velocityX += GAME_CONFIG.walkDecel * dt;
        if (f.velocityX > 0) f.velocityX = 0;
      }
    }
  }

  // Check attacks (can't attack while blocking)
  if (!f.attackLock && f.hitstun <= 0 && gameState.roundActive && !f.blocking) {
    const attackKeys: Array<keyof typeof input> = ['jab', 'cross', 'hook', 'upper', 'kick'];
    for (const attackKey of attackKeys) {
      if (attackKey !== 'left' && attackKey !== 'right' && attackKey !== 'jump' && attackKey !== 'block' && input[attackKey]) {
        const attack = ATTACKS[attackKey];
        f.attackLock = true;
        f.attackCooldown = attack.cooldown;
        f.state = 'attack';
        f.currentAttack = attackKey;
        f.attackTimer = attack.totalTime;

        // Create hitbox
        const hitbox: Hitbox = {
          id: `hitbox_${hitboxIdCounter++}`,
          ownerId: f.id,
          x: f.x + f.facing * 40,
          y: f.y - 50,
          width: attack.width,
          height: attack.height,
          damage: attack.damage,
          launchX: f.facing * attack.launchX,
          launchY: attack.launchY,
          hitstun: attack.hitstun,
          hitstop: attack.hitstop,
          lifetime: attack.hitEnd - attack.hitStart,
        };
        gameState.hitboxes.push(hitbox);
        break;
      }
    }
  }

  // Apply physics
  f = applyPhysics(f, dt);

  // Update state based on movement
  const lockedStates = ['attack', 'hit', 'ko', 'block'];
  if (!lockedStates.includes(f.state)) {
    if (!isOnGround(f)) {
      f.state = f.velocityY < 0 ? 'jump' : 'fall';
    } else if (moveDir !== 0) {
      f.state = 'walk';
    } else {
      f.state = 'idle';
    }
  }

  // Keep in bounds
  f.x = Math.max(GAME_CONFIG.fighterWidth / 2, Math.min(GAME_CONFIG.stageWidth - GAME_CONFIG.fighterWidth / 2, f.x));

  return f;
}

function applyPhysics(fighter: FighterState, dt: number): FighterState {
  let f = { ...fighter };

  // Apply gravity
  f.velocityY += GAME_CONFIG.gravity * dt;

  // Apply velocity
  f.x += f.velocityX * dt;
  f.y += f.velocityY * dt;

  // Ground collision
  if (f.y >= GAME_CONFIG.groundY) {
    f.y = GAME_CONFIG.groundY;
    f.velocityY = 0;
  }

  return f;
}

function isOnGround(fighter: FighterState): boolean {
  return fighter.y >= GAME_CONFIG.groundY - 1;
}

function updateHitboxes(hitboxes: Hitbox[], dt: number): Hitbox[] {
  return hitboxes
    .map(hb => ({ ...hb, lifetime: hb.lifetime - dt }))
    .filter(hb => hb.lifetime > 0);
}

function updateHitSparks(sparks: HitSpark[], dt: number): HitSpark[] {
  return sparks
    .map(s => ({ ...s, lifetime: s.lifetime - dt }))
    .filter(s => s.lifetime > 0);
}

function updateBlockSparks(sparks: BlockSpark[], dt: number): BlockSpark[] {
  return sparks
    .map(s => ({ ...s, lifetime: s.lifetime - dt }))
    .filter(s => s.lifetime > 0);
}

function checkHitboxCollisions(state: GameState): GameState {
  let newState = { ...state };
  const hitboxesToRemove: string[] = [];

  for (const hitbox of newState.hitboxes) {
    const target = hitbox.ownerId === 1 ? newState.fighter2 : newState.fighter1;
    
    if (target.state === 'ko') continue;
    if (target.hitstun > 0) continue; // Already in hitstun

    // Simple AABB collision
    const targetLeft = target.x - GAME_CONFIG.fighterWidth / 2;
    const targetRight = target.x + GAME_CONFIG.fighterWidth / 2;
    const targetTop = target.y - GAME_CONFIG.fighterHeight;
    const targetBottom = target.y;

    const hbLeft = hitbox.x - hitbox.width / 2;
    const hbRight = hitbox.x + hitbox.width / 2;
    const hbTop = hitbox.y - hitbox.height / 2;
    const hbBottom = hitbox.y + hitbox.height / 2;

    if (hbRight > targetLeft && hbLeft < targetRight && hbBottom > targetTop && hbTop < targetBottom) {
      // Hit!
      const isBlocking = target.blocking;
      
      // Calculate damage and effects based on blocking
      const damageMultiplier = isBlocking ? GAME_CONFIG.blockDamageMultiplier : 1;
      const hitstunMultiplier = isBlocking ? GAME_CONFIG.blockHitstunMultiplier : 1;
      const knockbackMultiplier = isBlocking ? GAME_CONFIG.blockKnockbackMultiplier : 1;
      
      const finalDamage = hitbox.damage * damageMultiplier;
      const finalHitstun = hitbox.hitstun * hitstunMultiplier;
      const finalLaunchX = hitbox.launchX * knockbackMultiplier;
      const finalLaunchY = isBlocking ? 0 : hitbox.launchY; // No vertical knockback when blocking

      const updatedTarget = {
        ...target,
        health: target.health - finalDamage,
        hitstun: finalHitstun,
        state: isBlocking ? 'block' as const : 'hit' as const,
        velocityX: finalLaunchX,
        velocityY: finalLaunchY,
        attackLock: false,
        attackTimer: 0,
        currentAttack: null,
      };

      if (hitbox.ownerId === 1) {
        newState.fighter2 = updatedTarget;
      } else {
        newState.fighter1 = updatedTarget;
      }

      // Apply hitstop (less if blocked)
      newState.hitstop = Math.max(newState.hitstop, isBlocking ? hitbox.hitstop * 0.5 : hitbox.hitstop);

      // Create appropriate spark effect
      if (isBlocking) {
        newState.blockSparks.push({
          id: `blockspark_${sparkIdCounter++}`,
          x: hitbox.x,
          y: hitbox.y,
          lifetime: 0.2,
        });
      } else {
        newState.hitSparks.push({
          id: `spark_${sparkIdCounter++}`,
          x: hitbox.x,
          y: hitbox.y,
          lifetime: 0.15,
        });
      }

      hitboxesToRemove.push(hitbox.id);
    }
  }

  newState.hitboxes = newState.hitboxes.filter(hb => !hitboxesToRemove.includes(hb.id));

  return newState;
}
