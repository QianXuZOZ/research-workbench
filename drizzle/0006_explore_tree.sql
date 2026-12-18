CREATE TABLE `research_topics` (
  `id` text PRIMARY KEY NOT NULL,
  `title` text NOT NULL,
  `status` text DEFAULT 'exploring' NOT NULL,
  `summary` text,
  `background` text,
  `target_venue` text,
  `keywords` text,
  `notes` text,
  `linked_paper_id` text,
  `linked_project_id` text,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL,
  `archived_at` text
);
CREATE INDEX `idx_research_topics_status_updated` ON `research_topics` (`status`,`updated_at`);

CREATE TABLE `research_steps` (
  `id` text PRIMARY KEY NOT NULL,
  `topic_id` text NOT NULL,
  `parent_id` text,
  `sort_order` integer DEFAULT 0 NOT NULL,
  `title` text NOT NULL,
  `goal` text,
  `plan` text,
  `success_criteria` text,
  `status` text DEFAULT 'todo' NOT NULL,
  `result` text,
  `feasibility` text DEFAULT 'unknown' NOT NULL,
  `feasibility_reason` text,
  `feasibility_by` text,
  `decision` text DEFAULT 'pending' NOT NULL,
  `evidence` text,
  `in_paper_outline` integer DEFAULT 0 NOT NULL,
  `outline_section` text,
  `created_by` text DEFAULT 'user' NOT NULL,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL,
  FOREIGN KEY (`topic_id`) REFERENCES `research_topics`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE INDEX `idx_research_steps_topic_parent_order` ON `research_steps` (`topic_id`,`parent_id`,`sort_order`);
CREATE INDEX `idx_research_steps_topic_feasibility` ON `research_steps` (`topic_id`,`feasibility`);
