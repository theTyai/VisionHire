// The database tables. Drizzle turns these definitions into SQL (see ../drizzle) and into typed queries.
// After changing this file run `npm run db:generate` to create a migration (a SQL file in ../drizzle).
// docs/how-it-works.md explains each table in plain language.
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  customType,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

// citext = text that ignores upper/lower case. Used for emails and join codes.
const citext = customType({ dataType: () => 'citext' });
const bytea = customType({ dataType: () => 'bytea' });
const ts = (name) => timestamp(name, { withTimezone: true, mode: 'date' });
// numeric comes back from PostgreSQL as a string; we keep it that way and convert where needed.
const num = (name, p) => numeric(name, { precision: p, scale: 2 });

export const ROLES = ['ADMIN', 'PARTICIPANT'];
export const QUESTION_TYPES = ['SINGLE', 'MULTIPLE', 'NUMERIC', 'TEXT', 'CODING'];
/** How many questions of each difficulty to pick at random for each student. */

export const LANGUAGES = ['C', 'CPP', 'JAVA', 'PYTHON', 'JAVASCRIPT'];
export const VERDICTS = ['ACCEPTED', 'WRONG_ANSWER', 'COMPILATION_ERROR', 'RUNTIME_ERROR', 'TIME_LIMIT', 'MEMORY_LIMIT', 'JUDGE_ERROR'];

// 1. Everyone who can sign in
export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: citext('email').notNull().unique(),
    name: text('name').notNull(),
    scholarNo: text('scholar_no').unique(),
    passwordHash: text('password_hash').notNull(),
    role: text('role', { enum: ROLES }).notNull().default('PARTICIPANT'),
    mustChangePassword: boolean('must_change_password').notNull().default(false),
    disabled: boolean('disabled').notNull().default(false),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [check('users_role_check', sql`${t.role} IN ('ADMIN','PARTICIPANT')`)],
);

// 2. One row per signed-in browser. Deleting a row signs that browser out.
export const sessions = pgTable(
  'sessions',
  {
    tokenHash: bytea('token_hash').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: ts('expires_at').notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

// 3. An exam
export const assessments = pgTable(
  'assessments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    joinCode: citext('join_code').notNull().unique(),
    title: text('title').notNull(),
    instructionsMd: text('instructions_md').notNull().default(''),
    status: text('status', { enum: ['DRAFT', 'PUBLISHED', 'CANCELLED', 'ARCHIVED'] })
      .notNull()
      .default('DRAFT'),
    startsAt: ts('starts_at'),
    endsAt: ts('ends_at'),
    durationMinutes: integer('duration_minutes').notNull(),
    registrationOpen: boolean('registration_open').notNull().default(true),
    maxParticipants: integer('max_participants'),
    passingMarks: num('passing_marks', 7),
    shuffleQuestions: boolean('shuffle_questions').notNull().default(true),
    shuffleOptions: boolean('shuffle_options').notNull().default(true),
    // Random question pool for exams without sections: null = everyone gets every question.
    pick: jsonb('pick').$type(),
    // Anti-cheat rules for this exam. See src/proctoring/rules.js for every setting.
    proctoring: jsonb('proctoring').$type().notNull().default({}),
    // Who may start: allowed networks (one IP or CIDR range per line, empty = anywhere) and an optional exam password.
    allowedIps: text('allowed_ips').notNull().default(''),
    accessPasswordHash: text('access_password_hash'),
    // Practice mode: students may check each answer straight away and see their result when they finish.
    practice: boolean('practice').notNull().default(false),
    // Certificates: null = none. Otherwise who gets one once results are published.
    certificate: jsonb('certificate').$type(),
    resultsPublished: boolean('results_published').notNull().default(false),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    check('assessments_status_check', sql`${t.status} IN ('DRAFT','PUBLISHED','CANCELLED','ARCHIVED')`),
    check('assessments_duration_check', sql`${t.durationMinutes} BETWEEN 1 AND 600`),
    check('assessments_window_check', sql`${t.endsAt} > ${t.startsAt}`),
    check('assessments_max_check', sql`${t.maxParticipants} > 0`),
    check('assessments_scheduled_check', sql`${t.status} IN ('DRAFT','CANCELLED') OR (${t.startsAt} IS NOT NULL AND ${t.endsAt} IS NOT NULL)`),
  ],
);

// 4. Who is allowed into which exam
export const registrations = pgTable(
  'registrations',
  {
    assessmentId: uuid('assessment_id')
      .notNull()
      .references(() => assessments.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.assessmentId, t.userId] }), index('registrations_user_idx').on(t.userId)],
);

// 5a. Timed parts of an exam (for example Aptitude 20 min, then Coding 60 min). Optional.
export const sections = pgTable(
  'sections',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    assessmentId: uuid('assessment_id')
      .notNull()
      .references(() => assessments.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    title: text('title').notNull(),
    durationMinutes: integer('duration_minutes').notNull(),
    pick: jsonb('pick').$type(), // null = every question in the section
  },
  (t) => [
    index('sections_assessment_idx').on(t.assessmentId, t.position),
    check('sections_duration_check', sql`${t.durationMinutes} BETWEEN 1 AND 600`),
  ],
);

// 5. Questions belong to one exam. Copying an exam copies its questions.
export const questions = pgTable(
  'questions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    assessmentId: uuid('assessment_id')
      .notNull()
      .references(() => assessments.id, { onDelete: 'cascade' }),
    type: text('type', { enum: QUESTION_TYPES }).notNull(),
    position: integer('position').notNull(),
    title: text('title').notNull(),
    bodyMd: text('body_md').notNull(),
    topic: text('topic').notNull().default(''),
    difficulty: text('difficulty', { enum: ['EASY', 'MEDIUM', 'HARD'] })
      .notNull()
      .default('MEDIUM'),
    marks: num('marks', 6).notNull(),
    negativeMarks: num('negative_marks', 6).notNull().default('0'),
    partialMarks: boolean('partial_marks').notNull().default(false),
    timeLimitMs: integer('time_limit_ms').notNull().default(2000),
    memoryLimitMb: integer('memory_limit_mb').notNull().default(256),
    // NUMERIC: the right number. TEXT: accepted answers, one per line. Never sent to participants.
    answerKey: text('answer_key').notNull().default(''),
    tolerance: numeric('tolerance', { precision: 12, scale: 4 }).notNull().default('0'),
    sectionId: uuid('section_id').references(() => sections.id, { onDelete: 'set null' }),
  },
  (t) => [
    index('questions_assessment_idx').on(t.assessmentId, t.position),
    check('questions_type_check', sql`${t.type} IN ('SINGLE','MULTIPLE','NUMERIC','TEXT','CODING')`),
    check('questions_difficulty_check', sql`${t.difficulty} IN ('EASY','MEDIUM','HARD')`),
    check('questions_marks_check', sql`${t.marks} > 0`),
    check('questions_negative_check', sql`${t.negativeMarks} >= 0`),
    check('questions_time_check', sql`${t.timeLimitMs} BETWEEN 100 AND 10000`),
    check('questions_memory_check', sql`${t.memoryLimitMb} BETWEEN 16 AND 1024`),
  ],
);

// 6. Choices for single and multiple-choice questions
export const options = pgTable(
  'options',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    questionId: uuid('question_id')
      .notNull()
      .references(() => questions.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    bodyMd: text('body_md').notNull(),
    isCorrect: boolean('is_correct').notNull().default(false), // never sent to participants
  },
  (t) => [index('options_question_idx').on(t.questionId)],
);

// 7. Test cases for coding questions
export const testCases = pgTable(
  'test_cases',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    questionId: uuid('question_id')
      .notNull()
      .references(() => questions.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    isSample: boolean('is_sample').notNull().default(false), // only samples are shown
    input: text('input').notNull(),
    expected: text('expected').notNull(),
    weight: num('weight', 6).notNull().default('1'),
  },
  (t) => [index('test_cases_question_idx').on(t.questionId), check('test_cases_weight_check', sql`${t.weight} >= 0`)],
);

// The paper: this student's question order, and option order for each question.

// 8. One student taking one exam
export const attempts = pgTable(
  'attempts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    assessmentId: uuid('assessment_id')
      .notNull()
      .references(() => assessments.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    paper: jsonb('paper').$type().notNull(),
    startedAt: ts('started_at').notNull().defaultNow(),
    endsAt: ts('ends_at').notNull(), // the only deadline that counts
    // Exams with sections: the plan, which section is open, and when it closes.
    sections: jsonb('sections').$type().notNull().default([]),
    currentSection: integer('current_section').notNull().default(0),
    sectionEndsAt: ts('section_ends_at'),
    submittedAt: ts('submitted_at'),
    submitReason: text('submit_reason', { enum: ['STUDENT', 'TIME_UP', 'ADMIN', 'VIOLATIONS'] }),
    lastSeenAt: ts('last_seen_at').notNull().defaultNow(),
    deviceNo: integer('device_no').notNull().default(1),
    // Integrity counters, kept up to date by the server from integrity_events.
    tabSwitches: integer('tab_switches').notNull().default(0),
    awayMs: bigint('away_ms', { mode: 'number' }).notNull().default(0),
    fullscreenExits: integer('fullscreen_exits').notNull().default(0),
    pastes: integer('pastes').notNull().default(0),
    integrityScore: integer('integrity_score').notNull().default(0),
    ip: text('ip'),
    clientId: text('client_id'), // a random id the browser keeps, to tell a refresh from a second device
    // A message an admin sent during the exam (shown as a banner at the student's next check-in).
    adminMessage: text('admin_message'),
    adminMessageAt: ts('admin_message_at'),
    disqualified: boolean('disqualified').notNull().default(false),
    // Seconds spent on each question, sent by the exam screen (for the analytics page).
    questionTimes: jsonb('question_times').$type().notNull().default({}),
    reviewNote: text('review_note'),
    score: num('score', 7),
    solvedCount: integer('solved_count').notNull().default(0),
    scoredAt: ts('scored_at'),
  },
  (t) => [
    unique('attempts_one_per_user').on(t.assessmentId, t.userId),
    index('attempts_running_idx')
      .on(t.endsAt)
      .where(sql`${t.submittedAt} IS NULL`),
    index('attempts_rank_idx').on(t.assessmentId, t.score.desc()),
    check('attempts_window_check', sql`${t.endsAt} > ${t.startedAt}`),
    check('attempts_reason_check', sql`(${t.submittedAt} IS NULL) = (${t.submitReason} IS NULL)`),
  ],
);

// 9. The latest answer to each question
export const answers = pgTable(
  'answers',
  {
    attemptId: uuid('attempt_id')
      .notNull()
      .references(() => attempts.id, { onDelete: 'cascade' }),
    questionId: uuid('question_id')
      .notNull()
      .references(() => questions.id, { onDelete: 'cascade' }),
    selectedOptions: uuid('selected_options').array(),
    code: text('code'),
    textAnswer: text('text_answer'), // NUMERIC and TEXT questions
    language: text('language', { enum: LANGUAGES }),
    forReview: boolean('for_review').notNull().default(false),
    version: bigint('version', { mode: 'number' }).notNull(), // an older save can never replace a newer one
    savedAt: ts('saved_at').notNull(),
    marksAwarded: num('marks_awarded', 6),
  },
  (t) => [
    primaryKey({ columns: [t.attemptId, t.questionId] }),
    check('answers_code_size', sql`octet_length(${t.code}) <= 65536`),
    check('answers_text_size', sql`length(${t.textAnswer}) <= 2000`),
  ],
);

// 10. Code sent to the judge. This table is also the queue.
export const submissions = pgTable(
  'submissions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    requestId: uuid('request_id').notNull(), // made by the browser; repeats are ignored
    attemptId: uuid('attempt_id')
      .notNull()
      .references(() => attempts.id, { onDelete: 'cascade' }),
    questionId: uuid('question_id')
      .notNull()
      .references(() => questions.id, { onDelete: 'cascade' }),
    sampleOnly: boolean('sample_only').notNull(), // true for "Run", false for "Submit"
    language: text('language', { enum: LANGUAGES }).notNull(),
    code: text('code').notNull(),
    customInput: text('custom_input'), // "Run with my input": no expected output, the student just sees what it prints
    status: text('status', { enum: ['QUEUED', 'RUNNING', ...VERDICTS] })
      .notNull()
      .default('QUEUED'),
    claimId: uuid('claim_id'),
    claimedUntil: ts('claimed_until'),
    tries: integer('tries').notNull().default(0),
    passed: integer('passed'),
    total: integer('total'),
    marks: num('marks', 6),
    details: jsonb('details'),
    createdAt: ts('created_at').notNull().defaultNow(),
    judgedAt: ts('judged_at'),
  },
  (t) => [
    unique('submissions_request_unique').on(t.attemptId, t.requestId),
    index('submissions_queue_idx')
      .on(t.sampleOnly.desc(), t.createdAt)
      .where(sql`${t.status} IN ('QUEUED','RUNNING')`),
    index('submissions_history_idx').on(t.attemptId, t.questionId, t.createdAt.desc()),
    check('submissions_code_size', sql`octet_length(${t.code}) BETWEEN 1 AND 65536`),
  ],
);

// 12. Everything suspicious the exam screen noticed (or the server noticed), one row per event.
export const integrityEvents = pgTable(
  'integrity_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    attemptId: uuid('attempt_id')
      .notNull()
      .references(() => attempts.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    questionId: uuid('question_id'),
    detail: jsonb('detail').notNull().default({}),
    clientAt: ts('client_at'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [index('integrity_events_attempt_idx').on(t.attemptId, t.createdAt)],
);

// 13. Webcam photos and screenshots taken during an exam. The image itself is a file on disk.
export const snapshots = pgTable(
  'snapshots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    attemptId: uuid('attempt_id')
      .notNull()
      .references(() => attempts.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['WEBCAM', 'SCREEN'] }).notNull(),
    path: text('path').notNull(),
    bytes: integer('bytes').notNull(),
    faces: integer('faces'), // what face detection counted in the browser, if it ran
    takenAt: ts('taken_at').notNull().defaultNow(),
  },
  (t) => [index('snapshots_attempt_idx').on(t.attemptId, t.takenAt)],
);

// 14. Pairs of students whose answers look alike (code, or the same wrong choices). Filled by the plagiarism check.
export const similarityPairs = pgTable(
  'similarity_pairs',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    assessmentId: uuid('assessment_id')
      .notNull()
      .references(() => assessments.id, { onDelete: 'cascade' }),
    questionId: uuid('question_id').references(() => questions.id, { onDelete: 'cascade' }), // null = choice answers overall
    attemptA: uuid('attempt_a')
      .notNull()
      .references(() => attempts.id, { onDelete: 'cascade' }),
    attemptB: uuid('attempt_b')
      .notNull()
      .references(() => attempts.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['CODE', 'CHOICES'] }).notNull(),
    similarity: integer('similarity').notNull(), // 0 to 100
    detail: jsonb('detail').notNull().default({}),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [index('similarity_assessment_idx').on(t.assessmentId, t.similarity.desc())],
);

// 15. Reusable questions, kept outside any exam. `data` is the same shape an admin sends to create a question.
export const bankQuestions = pgTable(
  'bank_questions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    type: text('type', { enum: QUESTION_TYPES }).notNull(),
    title: text('title').notNull(),
    topic: text('topic').notNull().default(''),
    difficulty: text('difficulty', { enum: ['EASY', 'MEDIUM', 'HARD'] })
      .notNull()
      .default('MEDIUM'),
    tags: text('tags')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    data: jsonb('data').$type().notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [index('bank_questions_created_idx').on(t.createdAt.desc())],
);

// 16. Notices an admin sends to everyone in an exam while it runs.
export const announcements = pgTable(
  'announcements',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    assessmentId: uuid('assessment_id')
      .notNull()
      .references(() => assessments.id, { onDelete: 'cascade' }),
    body: text('body').notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [index('announcements_assessment_idx').on(t.assessmentId, t.createdAt)],
);

// 17. "Report a problem" from a student during the exam (a wrong question, a broken test…).
export const issues = pgTable(
  'issues',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    attemptId: uuid('attempt_id')
      .notNull()
      .references(() => attempts.id, { onDelete: 'cascade' }),
    questionId: uuid('question_id').references(() => questions.id, { onDelete: 'set null' }),
    body: text('body').notNull(),
    reply: text('reply'),
    resolved: boolean('resolved').notNull().default(false),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [index('issues_attempt_idx').on(t.attemptId)],
);

// 11. What admins did, and when
export const adminLog = pgTable('admin_log', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  adminId: uuid('admin_id').references(() => users.id, { onDelete: 'set null' }),
  action: text('action').notNull(),
  targetId: uuid('target_id'),
  detail: jsonb('detail').notNull().default({}),
  createdAt: ts('created_at').notNull().defaultNow(),
});
