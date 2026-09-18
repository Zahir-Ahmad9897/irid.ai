-- Add semester_type to academic_semesters (fall / spring)
ALTER TABLE academic_semesters ADD COLUMN IF NOT EXISTS semester_type TEXT CHECK (semester_type IN ('fall', 'spring'));
