/* Display backend decisions; no risk thresholds or scoring formulas live here. */
(() => {
  const presentations = {
    SAFE: { label: 'MINIMAL RISK', color: '#10B981' },
    LOW: { label: 'LOW RISK', color: '#3B82F6' },
    MEDIUM: { label: 'MEDIUM RISK', color: '#F59E0B' },
    HIGH: { label: 'HIGH RISK', color: '#F97316' },
    CRITICAL: { label: 'CRITICAL RISK', color: '#EF4444' }
  };
  function score(data) {
    const value = data?.final_risk_score ?? data?.overall_score ?? data?.scorePct ?? data?.risk_score ?? data?.score;
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
  }
  function level(data) {
    const value = String(data?.risk_level || data?.overall_status || '').toUpperCase();
    return presentations[value] ? value : 'UNAVAILABLE';
  }
  function warning(data) {
    return data?.model_warning === true || data?.nlp_analysis?.is_scam === true || data?.ai_scan?.status === 'SUSPICIOUS';
  }
  function usable(data) {
    return data?.success !== false && score(data) !== null && level(data) !== 'UNAVAILABLE' &&
      (!data?.conversation?.coverage || data.conversation.coverage.analyzed > 0);
  }
  function status(data) {
    if (!usable(data)) return 'unavailable';
    if (['safe', 'warning', 'critical'].includes(data?.display_status)) return data.display_status;
    // Compatibility with older cached results: still use their supplied level, never the score.
    const band = level(data);
    return band === 'CRITICAL' ? 'critical' : warning(data) || ['MEDIUM', 'HIGH', 'UNAVAILABLE'].includes(band) ? 'warning' : 'safe';
  }
  function normalize(data) {
    const points = score(data), band = level(data);
    if (points === null || band === 'UNAVAILABLE') throw new Error('Scan response is missing the backend risk decision');
    return { ...data, pipeline_status: data.pipeline_status || data.status, status: status(data),
      risk_level: band, overall_status: band, final_risk_score: points, overall_score: points,
      score: points, scorePct: points, confidence: points / 100, confidence_kind: 'risk_score_fraction' };
  }
  function presentation(data) {
    const band = level(data);
    return { level: band, ...(presentations[band] || { label: 'NOT AVAILABLE', color: '#94A3B8' }) };
  }
  function aggregate(results) {
    const valid = results.filter(item => score(item) !== null && level(item) !== 'UNAVAILABLE');
    if (!valid.length) return null;
    const worst = valid.reduce((previous, item) => score(item) > score(previous) ? item : previous);
    const flagged = valid.find(warning);
    const display = status(worst) === 'critical' ? 'critical' : valid.some(item => status(item) === 'warning') ? 'warning' : 'safe';
    return normalize({ ...worst, display_status: display, model_warning: !!flagged,
      model_warning_scope: flagged && !warning(worst) ? 'other_chat_message' : 'selected_message',
      model_warning_message: flagged?.model_warning_message || flagged?.ai_scan?.warning_message || null });
  }
  globalThis.SuriinRisk = { score, level, warning, usable, status, normalize, presentation, aggregate };
})();
