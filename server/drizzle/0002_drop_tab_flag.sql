-- Exams that counted tab switches keep doing so, under the new Practice preset.
UPDATE "assessments" SET "proctoring" = '{"preset":"PRACTICE","trackEvents":true}'::jsonb WHERE "log_tab_switches" = true;--> statement-breakpoint
ALTER TABLE "assessments" DROP COLUMN "log_tab_switches";