const { createHmac, randomBytes, timingSafeEqual } = require('node:crypto');
const { inTransaction } = require('../../db/transaction');
const { canonicalEmail, conflict, denied, liveProfile } = require('./access');
const { uuid } = require('./invitations');
const { evidence } = require('./reconciliation');

// Used only by the separate recovery process. The HTTP runtime has no recovery table privileges.
function ownerRecovery(pool, provider, settings) {
  const { subject, operatorId, reference, kind, userPoolId, clientId, operationKey } = settings;
  const email = canonicalEmail(settings.email);
  if (!subject || !userPoolId || !clientId || !['lost_device', 'missing_identity'].includes(kind) ||
      uuid(operatorId) !== operatorId || uuid(reference) !== reference || !Buffer.isBuffer(operationKey) ||
      operationKey.length !== 32) throw denied();
  const binding = createHmac('sha256', operationKey).update(JSON.stringify([
    'owner-recovery-v1', userPoolId, clientId, operatorId, reference, subject, email, kind,
  ])).digest();
  const replacing = kind === 'missing_identity';

  async function audit(db, accountId, action, detail = {}) {
    await db.query(
      `INSERT INTO portal.audit_event (actor_kind, action, target_kind, target_key, occurred_at, change_detail)
       VALUES ('system',$1,'account',$2,clock_timestamp(),$3)`,
      [action, accountId, { reference_id: reference, operator_id: operatorId, kind, ...detail }]);
  }

  async function locked(work, begin = false) {
    return inTransaction(pool, async db => {
      const { rows: [credentials] } = await db.query(
        `SELECT current_database()='portal_dev' AND current_user='portal_dev_owner'
           AND current_user=session_user AND NOT rolsuper AS authorised
         FROM pg_roles WHERE rolname=current_user`);
      if (!credentials?.authorised) throw denied();
      const { rows } = await db.query("SELECT * FROM portal.account WHERE role='owner' FOR UPDATE");
      const [owner] = rows;
      if (rows.length !== 1 || !owner.activated_at) throw denied();
      const { rows: [job] } = await db.query(
        `SELECT *, proved_at > clock_timestamp()-interval '10 minutes' AS fresh
         FROM portal.owner_recovery WHERE reference_id=$1 FOR UPDATE`, [reference]);
      if (job) {
        if (!timingSafeEqual(binding, job.binding) || job.account_id !== owner.account_id) throw denied();
        if (job.stage === 'complete') return { stage: 'complete' };
        if (owner.auth_subject !== subject || owner.access_state !== 'disabled') throw conflict();
      } else if (!begin || owner.auth_subject !== subject || owner.access_state !== 'enabled') throw denied();
      return work(db, owner, job);
    });
  }

  async function prepare() {
    const current = await locked(async (db, owner, job) => {
      if (job) return { stage: job.stage };
      await db.query(
        `INSERT INTO portal.owner_recovery (reference_id,operator_id,account_id,original_subject,binding,kind,stage)
         VALUES ($1,$2,$3,$4,$5,$6,'suspended')`,
        [reference, operatorId, owner.account_id, subject, binding, kind]);
      await db.query("UPDATE portal.account SET access_state='disabled' WHERE account_id=$1", [owner.account_id]);
      await audit(db, owner.account_id, 'account.disabled', { from: 'enabled', to: 'disabled' });
      await audit(db, owner.account_id, 'recovery.started');
      return { stage: 'suspended' };
    }, true);
    if (!['suspended', 'requested'].includes(current.stage)) return current;

    // Only an explicit UserNotFound result establishes loss. Provider errors propagate.
    const original = await provider.getBySubject(subject);
    if (replacing ? original !== undefined :
      original?.sub !== subject || original.enabled !== true || canonicalEmail(original.email) !== email) throw denied();
    if (!await provider.sessionControlsReady()) throw denied();
    const claimed = await locked(async (db, owner, job) => {
      if (job.stage !== 'suspended') return { stage: job.stage };
      await db.query("UPDATE portal.owner_recovery SET stage='requested' WHERE reference_id=$1", [reference]);
      await audit(db, owner.account_id, 'recovery.requested');
      return { stage: 'requested', first: true };
    });
    if (claimed.stage !== 'requested') return claimed;
    let candidate = subject;
    if (replacing) {
      if (claimed.first) await provider.createPending({ email, operationId: reference });
      const matches = await provider.findByEmail(email);
      if (matches.length !== 1 || matches[0].operationId !== reference || !matches[0].sub ||
          matches[0].sub === subject) throw conflict();
      candidate = matches[0].sub;
      await checkCandidate(candidate);
    } else {
      // A lost reset response must never delete a newly enrolled authenticator on retry.
      if (!claimed.first) return { stage: 'requested', review: true };
      await provider.revokeSessions(subject);
      await provider.resetTotp(subject);
    }
    return locked(async (db, owner, job) => {
      if (job.stage !== 'requested') return { stage: job.stage };
      if (replacing && (await db.query('SELECT 1 FROM portal.account WHERE auth_subject=$1', [candidate])).rowCount) {
        throw conflict();
      }
      await db.query(
        `UPDATE portal.owner_recovery SET candidate_subject=$2, stage='ready', ready_at=clock_timestamp()
         WHERE reference_id=$1`, [reference, candidate]);
      await audit(db, owner.account_id, 'recovery.ready');
      return { stage: 'ready' };
    });
  }

  async function checkCandidate(candidate) {
    const profile = await provider.getBySubject(candidate);
    if (!profile || !profile.enabled || profile.sub !== candidate || canonicalEmail(profile.email) !== email ||
        (replacing && profile.operationId !== reference)) throw denied();
    return profile;
  }

  async function proofSession(token, requireVerified = true) {
    const profile = await liveProfile(provider, 'Bearer ' + token);
    const check = await locked(async (_db, _owner, job) => {
      if (!['ready','proved'].includes(job.stage) || profile.sub !== job.candidate_subject ||
          !(profile.authTime * 1000 > job.ready_at.getTime()) || canonicalEmail(profile.email) !== email) throw denied();
      return { stage: job.stage };
    });
    if (check.stage === 'complete' || (requireVerified && profile.emailVerified !== true) ||
        !await provider.hasTotp(token)) throw denied();
    return profile;
  }

  let challenge;
  let lastSent = 0;
  const hash = (token, code) => createHmac('sha256', operationKey).update(JSON.stringify([reference, token, code])).digest();

  async function sendProof(token) {
    await proofSession(token);
    if (Date.now() - lastSent < 60000) throw denied();
    lastSent = Date.now();
    const code = randomBytes(16).toString('hex');
    challenge = { digest: hash(token, code), until: lastSent + 300000, attempts: 0 };
    await settings.mail.sendRecoveryProof(email, code);
  }

  async function prove(token, code) {
    if (!challenge || challenge.until <= Date.now() || ++challenge.attempts > 5 ||
        typeof code !== 'string' || !/^[0-9a-f]{32}$/.test(code) ||
        !timingSafeEqual(challenge.digest, hash(token, code))) throw denied();
    challenge = undefined;
    const profile = await proofSession(token);
    await checkCandidate(profile.sub);
    return locked(async (db, owner, job) => {
      if (job.candidate_subject !== profile.sub || !['ready','proved'].includes(job.stage)) throw denied();
      await db.query("UPDATE portal.owner_recovery SET stage='proved', proved_at=clock_timestamp() WHERE reference_id=$1",
        [reference]);
      await audit(db, owner.account_id, 'recovery.proved');
      return { stage: 'proved' };
    });
  }

  async function finish() {
    const job = await locked(async (db, _owner, row) => {
      const approval = await evidence(db, settings);
      if (!approval || row.stage !== 'proved' || !row.fresh) throw denied();
      return { ...row, approval };
    });
    if (job.stage === 'complete') return job;
    const candidate = job.candidate_subject;
    if (replacing && await provider.getBySubject(subject) !== undefined) throw conflict();
    if (!(await checkCandidate(candidate)).emailVerified || !await provider.sessionControlsReady()) throw denied();
    await provider.revokeSessions(candidate);
    return locked(async (db, owner, current) => {
      if (!current.fresh || current.stage !== 'proved' || candidate !== current.candidate_subject ||
          job.approval !== await evidence(db, settings)) throw denied();
      const { rowCount } = await db.query(
        `UPDATE portal.account SET auth_subject=$1, access_state='enabled'
         WHERE account_id=$2 AND auth_subject=$3 AND role='owner' AND access_state='disabled'`,
        [candidate, owner.account_id, subject]);
      if (rowCount !== 1) throw conflict();
      await db.query("UPDATE portal.owner_recovery SET stage='complete', completed_at=clock_timestamp() WHERE reference_id=$1",
        [reference]);
      await audit(db, owner.account_id, 'recovery.completed', { replaced: replacing, evidence_id: job.approval });
      await audit(db, owner.account_id, 'account.enabled', { from: 'disabled', to: 'enabled' });
      return { stage: 'complete' };
    });
  }

  return { prepare, proofSession, sendProof, prove, finish };
}

module.exports = { ownerRecovery };
