// completeness.js: works out which learners are missing required documents (used by school.js and reports.js).
import { sb } from './common.js';
import { fetchAll, REQUIRED } from './schoolui.js';

export const TARGET = 85;   // school-wide completeness target (%)

export async function loadCompleteness(syId, { names = false } = {}) {
  const [types, grades, enr, docs, sf] = await Promise.all([
    sb.from('document_types').select('docutype_id,docu_name,requirement').eq('is_active', true).ilike('requirement', REQUIRED),
    sb.from('grade_levels').select('grade_id,grade_lvl_name,sort_order').order('sort_order'),
    fetchAll(() => sb.from('enrollments').select(`learner_id,grade_id${names ? ',learners(lrn,fname,mname,lname,suffix)' : ''}`).eq('sy_id', syId).order('enrollment_id')),
    fetchAll(() => sb.from('learner_documents').select('learner_id,docutype_id,docu_status').order('learner_docu_id')),
    fetchAll(() => sb.from('sf_records').select('sf_record_id,sf_status,enrollments!inner(sy_id)').eq('enrollments.sy_id', syId).neq('sf_status', 'Complete').order('sf_record_id')),
  ]);
  if (types.error) throw types.error;
  if (grades.error) throw grades.error;
  const req = types.data ?? [];
  const byLearner = new Map();
  for (const d of docs) {
    if (!byLearner.has(d.learner_id)) byLearner.set(d.learner_id, new Map());
    byLearner.get(d.learner_id).set(d.docutype_id, d.docu_status);
  }
  const learners = enr.map((e) => {
    const have = byLearner.get(e.learner_id) ?? new Map();
    const missing = [], outstanding = []; let returned = 0;
    for (const t of req) {
      const s = have.get(t.docutype_id);
      if (!s) missing.push(t.docu_name);
      else if (s !== 'Approved') { outstanding.push(t.docu_name); if (s === 'Returned') returned++; }
    }
    return { ...e, missing, outstanding, returned, complete: !missing.length && !outstanding.length };
  });
  return {
    grades: grades.data ?? [], learners, req,
    missingItems: learners.reduce((n, l) => n + l.missing.length, 0),
    returned: learners.reduce((n, l) => n + l.returned, 0),
    incompleteForms: sf.length,
  };
}
