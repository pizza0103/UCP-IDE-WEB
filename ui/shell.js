// App shell (classic script): screen titles, top tab switching and page start-up.
// Start-up runs on DOMContentLoaded, after every script has loaded, so the order of the script tags does not matter here.
    // Verification tools (trace export, golden compare, replay settings JSON) appear only with ?dev=1 in the address.
    if (/[?&]dev(=|&|$)/.test(globalThis.location?.search || '')) document.documentElement.classList.add('dev-mode');
    const SCREEN_HEAD={
      datahub:['데이터','Data Hub','① CSV 고르기 → ② 가상 하네스 연결 → ③ 통신 실습 열기 → ④ 재생·오류 진단 → ⑤ 응용 화면(GCS · Radar · Mission)에서 ▶'],
      comm:['실습','RS-232 통신 실습','TIA-232 · UART 9600 8N1 · 직접 실습 · AIS CSV 재생·오류 진단'],
      can:['실습','CAN 통신 실습','ISO 11898-1 · Classical CAN 2.0A · 직접 실습 · 비행 CAN CSV 재생·오류 진단'],
      arinc429:['실습','ARINC 429 통신 실습','32비트 워드 · 100 / 12.5 kbps · 직접 실습 · NASA 비행 데이터 수신·해석'],
      mil1553:['실습','MIL-STD-1553B 통신 실습','1 Mbps · Manchester II · BC 명령 → RT 응답 → BM 기록 · ISOT CSV 재생·오류 진단'],
      flight:['응용','Flight GCS','CAN으로 수신한 비행 데이터를 PFD · 지도 · 계기로 표시'],
      radar:['응용','AIS Radar','RS-232 실습 CSV로 받은 AIS 선박 위치를 지도에 표시'],
      mission:['응용','Mission Console','1553B 메시지와 비행 기록으로 항공전자 장비 상태 표시']
    };
    function switchMainTab(target) {
      const head = SCREEN_HEAD[target];
      if (head) [['screen-group',0],['screen-title',1],['screen-sub',2]].forEach(([id,i]) => { document.getElementById(id).textContent = head[i]; });
      const missionView = document.getElementById('view-mission');
      if (missionView) missionView.classList.toggle('active', target === 'mission');
      const missionTab = document.getElementById('tab-mission');
      if (missionTab) missionTab.classList.toggle('active', target === 'mission');
      document.getElementById('view-arinc429').classList.toggle('active',target === 'arinc429');
      document.getElementById('tab-arinc429').classList.toggle('active',target === 'arinc429');
      document.getElementById('view-mil1553').classList.toggle('active',target === 'mil1553');
      document.getElementById('tab-mil1553').classList.toggle('active',target === 'mil1553');
      // ARINC loads about 1 MB of NASA data, so it mounts the first time its tab opens.
      if(target === 'arinc429'){window.appMountArinc?.();requestAnimationFrame(()=>window.dispatchEvent(new Event('resize')));}
      document.getElementById('view-comm').classList.toggle('active', target === 'comm');
      document.getElementById('view-radar').classList.toggle('active', target === 'radar');
      document.getElementById('view-can').classList.toggle('active', target === 'can');
      document.getElementById('view-flight').classList.toggle('active', target === 'flight');
      document.getElementById('view-datahub').classList.toggle('active', target === 'datahub');
      document.getElementById('tab-datahub').classList.toggle('active', target === 'datahub');
      document.getElementById('tab-can').classList.toggle('active', target === 'can');
      document.getElementById('tab-flight').classList.toggle('active', target === 'flight');
      document.getElementById('tab-rs232').classList.toggle('active', target === 'comm');
      document.getElementById('tab-radar').classList.toggle('active', target === 'radar');

      if (target === 'flight') {
        requestAnimationFrame(() => window.appFlightGcsResize?.());
      } else if (target === 'can') {
        window.appRefreshCanObservation?.();
      } else if (target === 'radar' && aisMap) {
        requestAnimationFrame(() => aisMap.resize());
      } else if (target === 'comm') {
        requestAnimationFrame(() => { resizeAllCanvases(); window.appFlightUartScopeRefresh?.(); });
      }
    }


    /* =========================================================
       MODULE 6: INITIALIZATION & EVENTS
       ========================================================= */
    // 화면의 버튼·입력칸과 그것이 부르는 함수를 한곳에 모은 표: [요소 id, 이벤트, 실행할 함수].
    // 페이지를 다 읽은 뒤(DOMContentLoaded) 연결하므로 스크립트 파일 순서와 상관없다.
    const SCREEN_CONTROLS = [
      ['tab-datahub', 'click', () => switchMainTab('datahub')],
      ['tab-rs232', 'click', () => switchMainTab('comm')],
      ['tab-can', 'click', () => switchMainTab('can')],
      ['tab-arinc429', 'click', () => switchMainTab('arinc429')],
      ['tab-mil1553', 'click', () => switchMainTab('mil1553')],
      ['tab-flight', 'click', () => switchMainTab('flight')],
      ['tab-radar', 'click', () => switchMainTab('radar')],
      ['tab-mission', 'click', () => switchMainTab('mission')],
      ['txBaud', 'change', () => updateLiveFrameSpecBadge()],
      ['txDataBits', 'change', () => updateLiveFrameSpecBadge()],
      ['txParity', 'change', () => updateLiveFrameSpecBadge()],
      ['txStopBits', 'change', () => updateLiveFrameSpecBadge()],
      ['rxDataBits', 'change', () => updateLiveFrameSpecBadge()],
      ['rxParity', 'change', () => updateLiveFrameSpecBadge()],
      ['rxStopBits', 'change', () => updateLiveFrameSpecBadge()],
      ['btnModeManual', 'click', () => setInputMode('manual')],
      ['btnModeStream', 'click', () => setInputMode('stream')],
      ['rs232OpenDataHub', 'click', () => switchMainTab('datahub')],
      ['btnStreamPlayPause', 'click', () => toggleStreamPlayPause()],
      ['btnStreamStop', 'click', () => stopStreamPlayback()],
      ['btnStreamReset', 'click', () => resetStreamPlayback()],
      ['streamSpeedSelect', 'change', () => updateStreamSpeed()],
      ['btnClearResults', 'click', () => clearResults()],
      ['btnTransmit', 'click', () => executeTransmission()],
      ['app-convert-to-can', 'click', () => window.appRunGateway?.()],
      ['btnProjGlobe', 'click', () => setMapProjection('globe')],
      ['btnProjPort', 'click', () => setMapProjection('port')],
      ['btnProjShip3d', 'click', () => setMapProjection('ships3d')],
      ['btnFitAisBounds', 'click', () => fitToAisBounds()],
      ['mapTilerKey', 'change', event => saveMapTilerKey(event.target.value)],
      ['btnSatellite', 'click', () => toggleSatelliteLayer()],
      ['btnTerrain', 'click', () => toggle3DTerrain()],
      ['chkShowTrail', 'change', event => toggleAisTrail(event.target.checked)],
      ['chkShowLabel', 'change', event => toggleAisLabel(event.target.checked)],
      ['btnRadarPlaySym', 'click', () => toggleAisPlayPause()],
      ['sliderTimeSeek', 'input', event => handleAisSeek(event.target.value)],
      ['manifestSearchInput', 'input', event => filterAisVesselList(event.target.value)],
      ['chkSelectAllVessels', 'change', event => toggleSelectAllAisVessels(event.target.checked)],
    ];
    function connectScreenControls() {
      for (const [id, eventName, handler] of SCREEN_CONTROLS) document.getElementById(id).addEventListener(eventName, handler);
    }

    document.addEventListener('DOMContentLoaded', () => {
      connectScreenControls();
      document.getElementById('txDataBits').value = "8";
      document.getElementById('rxDataBits').value = "8";

      document.getElementById('txDataInput').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          executeTransmission();
        }
      });

      updateLiveFrameSpecBadge();
      resizeAllCanvases();
      initMapLibre();
    });

    window.addEventListener('resize', () => {
      resizeAllCanvases();
      if (aisMap) aisMap.resize();
    });
