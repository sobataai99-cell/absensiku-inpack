CREATE TABLE "absensi_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"token" text NOT NULL,
	"employee_id" uuid NOT NULL,
	"expires_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "absensi_sessions_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "attendance_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" uuid NOT NULL,
	"date" text NOT NULL,
	"kind" text NOT NULL,
	"clock_time" timestamp DEFAULT now() NOT NULL,
	"latitude" numeric(10, 7),
	"longitude" numeric(10, 7),
	"distance_meters" integer,
	"gps_status" text DEFAULT 'tanpa_gps' NOT NULL,
	"photo_id" uuid,
	"day_status" text DEFAULT 'hadir' NOT NULL,
	"note" text,
	"recorded_by" text,
	"is_manual" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "employees" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"type" text DEFAULT 'manufaktur' NOT NULL,
	"role" text DEFAULT 'karyawan' NOT NULL,
	"salary_mode" text DEFAULT 'bulanan' NOT NULL,
	"base_salary" integer DEFAULT 0 NOT NULL,
	"position_allowance" integer DEFAULT 0 NOT NULL,
	"tenure_allowance" integer DEFAULT 0 NOT NULL,
	"monthly_pcs_target" integer DEFAULT 0 NOT NULL,
	"clock_in_time" text DEFAULT '08:00' NOT NULL,
	"radius_meters" integer,
	"allow_outside_area" boolean DEFAULT false NOT NULL,
	"pin_hash" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"annual_leave_quota" integer DEFAULT 12 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "holidays" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"date" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	CONSTRAINT "holidays_date_unique" UNIQUE("date")
);
--> statement-breakpoint
CREATE TABLE "leave_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" uuid NOT NULL,
	"type" text NOT NULL,
	"start_date" text NOT NULL,
	"end_date" text NOT NULL,
	"days" integer DEFAULT 1 NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"proof_id" uuid,
	"status" text DEFAULT 'menunggu' NOT NULL,
	"decided_by" text,
	"decided_at" timestamp,
	"note" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "media_uploads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text DEFAULT 'selfie' NOT NULL,
	"mime" text DEFAULT 'image/jpeg' NOT NULL,
	"data_base64" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" text DEFAULT '' NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "work_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" uuid NOT NULL,
	"date" text NOT NULL,
	"tariff_id" uuid,
	"kind" text DEFAULT 'produksi' NOT NULL,
	"qty" integer DEFAULT 0 NOT NULL,
	"note" text,
	"status" text DEFAULT 'menunggu' NOT NULL,
	"decided_by" text,
	"decided_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "work_tariffs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"group" text DEFAULT 'produksi' NOT NULL,
	"fee" integer DEFAULT 0 NOT NULL,
	"unit" text DEFAULT 'pcs' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "work_tariffs_code_unique" UNIQUE("code")
);
--> statement-breakpoint
ALTER TABLE "absensi_sessions" ADD CONSTRAINT "absensi_sessions_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_logs" ADD CONSTRAINT "attendance_logs_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_logs" ADD CONSTRAINT "attendance_logs_photo_id_media_uploads_id_fk" FOREIGN KEY ("photo_id") REFERENCES "public"."media_uploads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_proof_id_media_uploads_id_fk" FOREIGN KEY ("proof_id") REFERENCES "public"."media_uploads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_reports" ADD CONSTRAINT "work_reports_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_reports" ADD CONSTRAINT "work_reports_tariff_id_work_tariffs_id_fk" FOREIGN KEY ("tariff_id") REFERENCES "public"."work_tariffs"("id") ON DELETE no action ON UPDATE no action;