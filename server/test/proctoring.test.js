import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '../src/db/client.js';
import { attempts, integrityEvents } from '../src/db/schema.js';
import { PRESETS } from '../src/proctoring/rules.js';
import { makeExam, makeUser, register, reset } from './helpers.js';

beforeEach(reset);

async function setup(proctoring) {
  const admin = await makeUser('ADMIN');
  const student = await makeUser();
  const exam = await makeExam(admin.user.id, { proctoring });
  await register(exam.assessment.id, student.user.id);
  const start = await student.agent.post(`/api/assessments/${exam.assessment.id}/start`).send({}).expect(201);
  const attemptId = start.body.attemptId;
  const open = await student.agent.post(`/api/attempts/${attemptId}/open`).send({ clientId: 'browser-a' }).expect(200);
  const device = open.body.attempt.deviceNo;
  const send = (events) => student.agent.post(`/api/attempts/${attemptId}/events`).send({ device, events });
  return { admin, student, exam, attemptId, device, open: open.body, send };
}
const row = async (id) => (await db.select().from(attempts).where(eq(attempts.id, id)))[0];

describe('proctoring', () => {
  it('sends the exam rules to the exam screen', async () => {
    const { open } = await setup(PRESETS.STRICT);
    expect(open.assessment.proctoring.requireFullscreen).toBe(true);
    expect(open.assessment.proctoring.maxTabSwitches).toBe(3);
  });

  it('ignores events when proctoring is off', async () => {
    const { send, attemptId } = await setup({});
    await send([{ type: 'LEFT_WINDOW' }]).expect(200);
    expect((await row(attemptId)).tabSwitches).toBe(0);
  });

  it('counts events on the server and warns', async () => {
    const { send, attemptId } = await setup(PRESETS.PRACTICE);
    const r = await send([
      { type: 'LEFT_WINDOW' },
      { type: 'RETURNED', detail: { awayMs: 4000 } },
      { type: 'PASTE', detail: { length: 300, preview: 'int main' } },
    ]).expect(200);
    expect(r.body.warning).toMatch(/left the exam window/);
    expect(r.body.submitted).toBe(false);
    const t = await row(attemptId);
    expect(t.tabSwitches).toBe(1);
    expect(t.awayMs).toBe(4000);
    expect(t.pastes).toBe(1);
    expect(t.integrityScore).toBe(6);
  });

  it('submits the exam automatically at the limit', async () => {
    const { send, attemptId } = await setup(PRESETS.STRICT);
    const first = await send([{ type: 'LEFT_WINDOW' }]).expect(200);
    expect(first.body.warning).toMatch(/Warning 1 of 3/);
    await send([{ type: 'LEFT_WINDOW' }]).expect(200);
    const third = await send([{ type: 'LEFT_WINDOW' }]).expect(200);
    expect(third.body.submitted).toBe(true);
    const t = await row(attemptId);
    expect(t.submitReason).toBe('VIOLATIONS');
    const ev = await db.select().from(integrityEvents).where(eq(integrityEvents.attemptId, attemptId));
    expect(ev.some((e) => e.type === 'AUTO_SUBMITTED')).toBe(true);
  });

  it('submits after too much time away', async () => {
    const { send } = await setup({ ...PRESETS.PRACTICE, maxAwaySeconds: 30 });
    const r = await send([{ type: 'LEFT_WINDOW' }, { type: 'RETURNED', detail: { awayMs: 31_000 } }]).expect(200);
    expect(r.body.submitted).toBe(true);
  });

  it('refuses events only the server may create', async () => {
    const { send } = await setup(PRESETS.PRACTICE);
    await send([{ type: 'AUTO_SUBMITTED' }]).expect(400);
    await send([{ type: 'IP_CHANGE' }]).expect(400);
  });

  it('a refresh is not a second device, another browser is', async () => {
    const { student, attemptId } = await setup(PRESETS.PRACTICE);
    await student.agent.post(`/api/attempts/${attemptId}/open`).send({ clientId: 'browser-a' }).expect(200);
    let ev = await db.select().from(integrityEvents).where(eq(integrityEvents.attemptId, attemptId));
    expect(ev.filter((e) => e.type === 'DEVICE_TAKEOVER')).toHaveLength(0);
    await student.agent.post(`/api/attempts/${attemptId}/open`).send({ clientId: 'browser-b' }).expect(200);
    ev = await db.select().from(integrityEvents).where(eq(integrityEvents.attemptId, attemptId));
    expect(ev.filter((e) => e.type === 'DEVICE_TAKEOVER')).toHaveLength(1);
  });

  it('admins see the report, can message and disqualify', async () => {
    const { admin, send, attemptId, student } = await setup(PRESETS.PRACTICE);
    await send([{ type: 'LEFT_WINDOW' }]).expect(200);
    const rep = await admin.agent.get(`/api/admin/attempts/${attemptId}/integrity`).expect(200);
    expect(rep.body.events[0].text).toBe('Left the exam window');
    await student.agent.get(`/api/admin/attempts/${attemptId}/integrity`).expect(403);
    await admin.agent.post(`/api/admin/attempts/${attemptId}/message`).send({ text: 'Eyes on your screen' }).expect(200);
    const state = await student.agent.get(`/api/attempts/${attemptId}/state`).expect(200);
    expect(state.body.adminMessage).toBe('Eyes on your screen');
    await admin.agent.post(`/api/admin/attempts/${attemptId}/review`).send({ disqualified: true, note: 'Pasted full solution' }).expect(200);
    expect((await row(attemptId)).disqualified).toBe(true);
  });
});

describe('snapshots and plagiarism', () => {
  it('stores a webcam JPEG and refuses anything else', async () => {
    const { student, attemptId, device, admin } = await setup(PRESETS.STRICT);
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]).toString('base64');
    const r = await student.agent
      .post(`/api/attempts/${attemptId}/snapshots`)
      .send({ device, kind: 'WEBCAM', image: `data:image/jpeg;base64,${jpeg}`, faces: 0 })
      .expect(201);
    await student.agent
      .post(`/api/attempts/${attemptId}/snapshots`)
      .send({ device, kind: 'WEBCAM', image: Buffer.from('<?php evil ?>'.repeat(20)).toString('base64') })
      .expect(400);
    await student.agent.post(`/api/attempts/${attemptId}/snapshots`).send({ device, kind: 'SCREEN', image: jpeg }).expect(400); // screen share is off
    const rep = await admin.agent.get(`/api/admin/attempts/${attemptId}/integrity`).expect(200);
    expect(rep.body.snapshots[0].flags).toEqual(['no face']);
    await admin.agent.get(`/api/admin/snapshots/${r.body.id}`).expect(200).expect('content-type', /jpeg/);
    await student.agent.get(`/api/admin/snapshots/${r.body.id}`).expect(403);
  });

  it('finds two students who submitted the same code', async () => {
    const admin = await makeUser('ADMIN');
    const exam = await makeExam(admin.user.id);
    const code = `#include <bits/stdc++.h>
using namespace std;
int main(){ long long a,b; cin>>a>>b; vector<long long> v; for(int i=0;i<10;i++) v.push_back(a*i+b);
 long long s=0; for(auto x: v) s+=x; if (s % 2 == 0) cout << a+b << endl; else cout << b+a << endl; return 0; }`;
    const ids = [];
    for (const variant of [code, code.replace(/\bs\b/g, 'total').replace(/\bv\b/g, 'arr'), 'print(sum(map(int, input().split())))']) {
      const s = await makeUser();
      await register(exam.assessment.id, s.user.id);
      const st = await s.agent.post(`/api/assessments/${exam.assessment.id}/start`).send({}).expect(201);
      const op = await s.agent.post(`/api/attempts/${st.body.attemptId}/open`).send({}).expect(200);
      await s.agent
        .post(`/api/attempts/${st.body.attemptId}/questions/${exam.coding.id}/submit`)
        .send({ device: op.body.attempt.deviceNo, requestId: crypto.randomUUID(), language: 'CPP', code: variant })
        .expect(202);
      await s.agent.post(`/api/attempts/${st.body.attemptId}/submit`).send({ device: op.body.attempt.deviceNo }).expect(200);
      ids.push(st.body.attemptId);
    }
    await admin.agent.post(`/api/admin/assessments/${exam.assessment.id}/plagiarism/run`).send({}).expect(200);
    const list = await admin.agent.get(`/api/admin/assessments/${exam.assessment.id}/plagiarism`).expect(200);
    expect(list.body.pairs).toHaveLength(1);
    expect(new Set([list.body.pairs[0].a.attemptId, list.body.pairs[0].b.attemptId])).toEqual(new Set(ids.slice(0, 2)));
    const pair = await admin.agent.get(`/api/admin/plagiarism/pairs/${list.body.pairs[0].id}`).expect(200);
    expect(pair.body.a.code).toContain('main');
  });
});
