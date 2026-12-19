CREATE EXTENSION IF NOT EXISTS citext;
--> statement-breakpoint
CREATE TABLE "admin_log" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "admin_log_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"admin_id" uuid,
	"action" text NOT NULL,
	"target_id" uuid,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "answers" (
	"attempt_id" uuid NOT NULL,
	"question_id" uuid NOT NULL,
	"selected_options" uuid[],
	"code" text,
	"language" text,
	"for_review" boolean DEFAULT false NOT NULL,
	"version" bigint NOT NULL,
	"saved_at" timestamp with time zone NOT NULL,
	"marks_awarded" numeric(6, 2),
	CONSTRAINT "answers_attempt_id_question_id_pk" PRIMARY KEY("attempt_id","question_id"),
	CONSTRAINT "answers_code_size" CHECK (octet_length("answers"."code") <= 65536)
);
--> statement-breakpoint
CREATE TABLE "assessments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"join_code" "citext" NOT NULL,
	"title" text NOT NULL,
	"instructions_md" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"starts_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"duration_minutes" integer NOT NULL,
	"registration_open" boolean DEFAULT true NOT NULL,
	"max_participants" integer,
	"passing_marks" numeric(7, 2),
	"shuffle_questions" boolean DEFAULT true NOT NULL,
	"shuffle_options" boolean DEFAULT true NOT NULL,
	"log_tab_switches" boolean DEFAULT false NOT NULL,
	"results_published" boolean DEFAULT false NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assessments_join_code_unique" UNIQUE("join_code"),
	CONSTRAINT "assessments_status_check" CHECK ("assessments"."status" IN ('DRAFT','PUBLISHED','CANCELLED','ARCHIVED')),
	CONSTRAINT "assessments_duration_check" CHECK ("assessments"."duration_minutes" BETWEEN 1 AND 600),
	CONSTRAINT "assessments_window_check" CHECK ("assessments"."ends_at" > "assessments"."starts_at"),
	CONSTRAINT "assessments_max_check" CHECK ("assessments"."max_participants" > 0),
	CONSTRAINT "assessments_scheduled_check" CHECK ("assessments"."status" IN ('DRAFT','CANCELLED') OR ("assessments"."starts_at" IS NOT NULL AND "assessments"."ends_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"assessment_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"paper" jsonb NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"submitted_at" timestamp with time zone,
	"submit_reason" text,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"device_no" integer DEFAULT 1 NOT NULL,
	"tab_switches" integer DEFAULT 0 NOT NULL,
	"score" numeric(7, 2),
	"solved_count" integer DEFAULT 0 NOT NULL,
	"scored_at" timestamp with time zone,
	CONSTRAINT "attempts_one_per_user" UNIQUE("assessment_id","user_id"),
	CONSTRAINT "attempts_window_check" CHECK ("attempts"."ends_at" > "attempts"."started_at"),
	CONSTRAINT "attempts_reason_check" CHECK (("attempts"."submitted_at" IS NULL) = ("attempts"."submit_reason" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "options" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"question_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"body_md" text NOT NULL,
	"is_correct" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "questions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"assessment_id" uuid NOT NULL,
	"type" text NOT NULL,
	"position" integer NOT NULL,
	"title" text NOT NULL,
	"body_md" text NOT NULL,
	"topic" text DEFAULT '' NOT NULL,
	"difficulty" text DEFAULT 'MEDIUM' NOT NULL,
	"marks" numeric(6, 2) NOT NULL,
	"negative_marks" numeric(6, 2) DEFAULT '0' NOT NULL,
	"partial_marks" boolean DEFAULT false NOT NULL,
	"time_limit_ms" integer DEFAULT 2000 NOT NULL,
	"memory_limit_mb" integer DEFAULT 256 NOT NULL,
	CONSTRAINT "questions_type_check" CHECK ("questions"."type" IN ('SINGLE','MULTIPLE','CODING')),
	CONSTRAINT "questions_difficulty_check" CHECK ("questions"."difficulty" IN ('EASY','MEDIUM','HARD')),
	CONSTRAINT "questions_marks_check" CHECK ("questions"."marks" > 0),
	CONSTRAINT "questions_negative_check" CHECK ("questions"."negative_marks" >= 0),
	CONSTRAINT "questions_time_check" CHECK ("questions"."time_limit_ms" BETWEEN 100 AND 10000),
	CONSTRAINT "questions_memory_check" CHECK ("questions"."memory_limit_mb" BETWEEN 16 AND 1024)
);
--> statement-breakpoint
CREATE TABLE "registrations" (
	"assessment_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "registrations_assessment_id_user_id_pk" PRIMARY KEY("assessment_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"token_hash" "bytea" PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "submissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" uuid NOT NULL,
	"attempt_id" uuid NOT NULL,
	"question_id" uuid NOT NULL,
	"sample_only" boolean NOT NULL,
	"language" text NOT NULL,
	"code" text NOT NULL,
	"status" text DEFAULT 'QUEUED' NOT NULL,
	"claim_id" uuid,
	"claimed_until" timestamp with time zone,
	"tries" integer DEFAULT 0 NOT NULL,
	"passed" integer,
	"total" integer,
	"marks" numeric(6, 2),
	"details" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"judged_at" timestamp with time zone,
	CONSTRAINT "submissions_request_unique" UNIQUE("attempt_id","request_id"),
	CONSTRAINT "submissions_code_size" CHECK (octet_length("submissions"."code") BETWEEN 1 AND 65536)
);
--> statement-breakpoint
CREATE TABLE "test_cases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"question_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"is_sample" boolean DEFAULT false NOT NULL,
	"input" text NOT NULL,
	"expected" text NOT NULL,
	"weight" numeric(6, 2) DEFAULT '1' NOT NULL,
	CONSTRAINT "test_cases_weight_check" CHECK ("test_cases"."weight" >= 0)
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" "citext" NOT NULL,
	"name" text NOT NULL,
	"scholar_no" text,
	"password_hash" text NOT NULL,
	"role" text DEFAULT 'PARTICIPANT' NOT NULL,
	"must_change_password" boolean DEFAULT false NOT NULL,
	"disabled" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email"),
	CONSTRAINT "users_scholar_no_unique" UNIQUE("scholar_no"),
	CONSTRAINT "users_role_check" CHECK ("users"."role" IN ('ADMIN','PARTICIPANT'))
);
--> statement-breakpoint
ALTER TABLE "admin_log" ADD CONSTRAINT "admin_log_admin_id_users_id_fk" FOREIGN KEY ("admin_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "answers" ADD CONSTRAINT "answers_attempt_id_attempts_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."attempts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "answers" ADD CONSTRAINT "answers_question_id_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."questions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessments" ADD CONSTRAINT "assessments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attempts" ADD CONSTRAINT "attempts_assessment_id_assessments_id_fk" FOREIGN KEY ("assessment_id") REFERENCES "public"."assessments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attempts" ADD CONSTRAINT "attempts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "options" ADD CONSTRAINT "options_question_id_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."questions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "questions" ADD CONSTRAINT "questions_assessment_id_assessments_id_fk" FOREIGN KEY ("assessment_id") REFERENCES "public"."assessments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "registrations" ADD CONSTRAINT "registrations_assessment_id_assessments_id_fk" FOREIGN KEY ("assessment_id") REFERENCES "public"."assessments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "registrations" ADD CONSTRAINT "registrations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_attempt_id_attempts_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."attempts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_question_id_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."questions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "test_cases" ADD CONSTRAINT "test_cases_question_id_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."questions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attempts_running_idx" ON "attempts" USING btree ("ends_at") WHERE "attempts"."submitted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "attempts_rank_idx" ON "attempts" USING btree ("assessment_id","score" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "options_question_idx" ON "options" USING btree ("question_id");--> statement-breakpoint
CREATE INDEX "questions_assessment_idx" ON "questions" USING btree ("assessment_id","position");--> statement-breakpoint
CREATE INDEX "registrations_user_idx" ON "registrations" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "submissions_queue_idx" ON "submissions" USING btree ("sample_only" DESC NULLS LAST,"created_at") WHERE "submissions"."status" IN ('QUEUED','RUNNING');--> statement-breakpoint
CREATE INDEX "submissions_history_idx" ON "submissions" USING btree ("attempt_id","question_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "test_cases_question_idx" ON "test_cases" USING btree ("question_id");