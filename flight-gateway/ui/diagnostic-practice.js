// Diagnosis practice exercises shown inside the CAN lab.
import { DiagnosticExercises } from '../core/diagnostic-exercises.js';
let exercise = null,
  grades = [];
// Runs in the browser so the static (GitHub Pages) build needs no server. JSON copy keeps the old request/response isolation.
const exercises = new DiagnosticExercises();
const esc = v =>
  String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
export function initDiagnosticPractice() {
  const host = document.getElementById('diagnostic-practice-host');
  if (!host || host.dataset.mounted) return;
  host.dataset.mounted = 'true';
  const style = document.createElement('style');
  style.textContent =
    '.practice-wire{overflow:auto;max-height:150px;font:10px Consolas;line-height:2}.practice-wire span{display:inline-block;border-right:1px solid #385269;min-width:12px;text-align:center}.practice-tools{display:flex;gap:7px;align-items:center;flex-wrap:wrap}.practice-tools textarea{background:#0b1929;color:#dbeafa;border:1px solid #355473;padding:6px;min-width:220px;max-width:100%}';
  document.head.append(style);
  host.innerHTML =
    '<details class="ui-panel" id="diagnostic-practice"><summary>Student Diagnostic Practice · 관측 기반 진단 제출</summary><p class="ui-muted">새 문제는 브라우저 안의 가상 CAN 버스에서 오류와 재시도를 계산합니다. 정답·오류명은 제출 전 응답에 포함되지 않습니다. 아래 관측 비트로 진단하세요. 기존 Advanced 패널은 정답이 보이는 실습실이며 이 문제와 별개입니다.</p><div class="practice-tools"><button id="practice-new">새 관측 문제</button><select id="practice-choice" aria-label="진단 선택"><option value="">오류 진단 선택</option>' +
    ['BIT_ERROR', 'STUFF_ERROR', 'FORM_ERROR', 'CRC_ERROR', 'ACK_ERROR']
      .map(x => '<option>' + x + '</option>')
      .join('') +
    '</select><textarea id="practice-notes" rows="2" placeholder="관측 비트/필드와 진단 근거"></textarea><button id="practice-submit" disabled>진단 제출</button><button id="practice-export" disabled>채점 기록 JSON</button></div><div id="practice-status" role="status">문제 대기 · 정답은 제출 후 공개</div><div id="practice-observations"></div><div id="practice-grade" class="ui-readout"></div></details>';
  const get = id => host.querySelector('#' + id),
    request = async (url, body) =>
      JSON.parse(
        JSON.stringify(
          url.endsWith('/exercise')
            ? exercises.create()
            : exercises.submit(body.exercise_id, body.diagnosis, body.notes || '')
        )
      );
  const update = () => {
    get('practice-submit').disabled =
      !exercise || !get('practice-choice').value || exercise.submitted;
  };
  get('practice-choice').onchange = update;
  get('practice-new').onclick = async () => {
    get('practice-new').disabled = true;
    get('practice-status').textContent = '관측 문제 생성 중';
    get('practice-grade').replaceChildren();
    try {
      exercise = await request('./api/diagnostics/exercise', {});
      get('practice-choice').value = '';
      get('practice-notes').value = '';
      get('practice-status').textContent = '관측 준비 · ' + exercise.exercise_id + ' · 정답 비공개';
      get('practice-observations').innerHTML =
        '<div class="ui-muted">' +
        esc(exercise.task) +
        ' · ' +
        exercise.bitrate / 1000 +
        'kbps</div>' +
        exercise.attempts
          .map(
            a =>
              '<section><b>Attempt ' +
              a.attempt_id +
              ' / message ' +
              a.message_id +
              ' · ' +
              (a.received ? 'RX ACCEPT' : 'NO RX') +
              '</b><div class="practice-wire">' +
              a.wire
                .map((b, i) => '<span title="#' + i + ' ' + esc(b.field) + '">' + b.bit + '</span>')
                .join('') +
              '</div><details><summary>관측 필드 / TX 기준</summary><pre class="ui-readout">' +
              esc(
                JSON.stringify({ observed: a.wire, tx_reference: exercise.tx_reference }, null, 2)
              ) +
              '</pre></details></section>'
          )
          .join('');
      update();
    } catch (e) {
      exercise = null;
      get('practice-status').textContent = '문제 생성 실패: ' + e.message;
      update();
    } finally {
      get('practice-new').disabled = false;
    }
  };
  get('practice-submit').onclick = async () => {
    get('practice-submit').disabled = true;
    try {
      const grade = await request('./api/diagnostics/submit', {
        exercise_id: exercise.exercise_id,
        diagnosis: get('practice-choice').value,
        notes: get('practice-notes').value
      });
      exercise.submitted = true;
      grades.push(grade);
      get('practice-status').textContent = grade.correct ? '제출 완료 · 정답' : '제출 완료 · 오답';
      get('practice-grade').textContent =
        '공개 정답: ' +
        grade.revealed_error +
        '\n' +
        grade.explanation +
        '\n' +
        (grade.notes || '');
      get('practice-export').disabled = false;
    } catch (e) {
      get('practice-status').textContent = '제출 실패: ' + e.message;
      update();
    }
  };
  get('practice-export').onclick = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify({ kind: 'submitted-diagnostic-records', grades }, null, 2)], {
        type: 'application/json'
      })
    );
    a.download = 'diagnostic-submissions.json';
    a.click();
    URL.revokeObjectURL(a.href);
  };
}
