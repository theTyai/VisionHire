import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '../src/db/client.js';
import { attempts, integrityEvents } from '../src/db/schema.js';
import { PRESETS } from '../src/proctoring/rules.js';
import { makeExam, makeUser, register, reset } from './helpers.js';

beforeEach(reset);

async function setup(proctoring: Record<string, unknown>) {
  const admin = await makeUser('ADMIN');
  const student = await makeUser();
  const exam = await makeExam(admin.user.id, { proctoring });
  await register(exam.assessment.id, student.user.id);
  const start = await student.agent.post(`/api/assessments/${exam.assessment.id}/start`).send({}).expect(201);
  const attemptId = start.body.attemptId as string;
  const open = await student.agent.post(`/api/attempts/${attemptId}/open`).send({ clientId: 'browser-a' }).expect(200);
  const device = open.body.attempt.deviceNo as number;
  const send = (events: object[]) => student.agent.post(`/api/attempts/${attemptId}/events`).send({ device, events });
  return { admin, student, exam, attemptId, device, open: open.body, send };
}
const row = async (id: string) => (await db.select().from(attempts).where(eq(attempts.id, id)))[0];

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
    const r = await send([{ type: 'LEFT_WINDOW' }, { type: 'RETURNED', detail: { awayMs: 4000 } }, { type: 'PASTE', detail: { length: 300, preview: 'int main' } }]).expect(200);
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
