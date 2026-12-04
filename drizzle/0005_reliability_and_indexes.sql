CREATE INDEX IF NOT EXISTS `idx_research_links_target` ON `research_links` (`target_type`, `target_id`);
CREATE INDEX IF NOT EXISTS `idx_hypotheses_question` ON `hypotheses` (`question_id`);
CREATE INDEX IF NOT EXISTS `idx_experiments_hypothesis` ON `experiments` (`hypothesis_id`);
CREATE INDEX IF NOT EXISTS `idx_findings_experiment` ON `findings` (`experiment_id`);
CREATE INDEX IF NOT EXISTS `idx_findings_run` ON `findings` (`run_id`);
CREATE INDEX IF NOT EXISTS `idx_artifacts_experiment` ON `artifacts` (`experiment_id`);
CREATE INDEX IF NOT EXISTS `idx_artifacts_run` ON `artifacts` (`run_id`);
CREATE INDEX IF NOT EXISTS `idx_promotion_evidence_metric` ON `promotion_evidence_links` (`metric_id`);
CREATE INDEX IF NOT EXISTS `idx_promotion_evidence_entity` ON `promotion_evidence_links` (`entity_type`, `entity_id`);

CREATE TABLE IF NOT EXISTS `mcp_consumed_tokens` (
  `nonce` text PRIMARY KEY NOT NULL,
  `expires_at` text NOT NULL,
  `consumed_at` text NOT NULL
);
CREATE INDEX IF NOT EXISTS `idx_mcp_consumed_expires` ON `mcp_consumed_tokens` (`expires_at`);
