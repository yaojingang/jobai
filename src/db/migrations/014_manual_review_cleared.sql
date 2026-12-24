-- 014: 人工复核确认状态（HR 核实后标记已完成人工复核，移出待复核列表并记录复核人与时间）
ALTER TABLE reviews
  ADD COLUMN IF NOT EXISTS manual_review_cleared_at timestamptz,
  ADD COLUMN IF NOT EXISTS manual_review_cleared_by text;
