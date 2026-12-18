# 최종 검증 결과 (2026-12-19)

서버 없는 정적 호스팅(GitHub Pages와 같은 조건)에서 실제 브라우저(Chrome, 1366×768)로 앱을 클릭해 확인한 결과입니다. 모든 흐름에서 브라우저 콘솔 오류는 0개였습니다.

단위 시험: npm test 477/477, ARINC 104/104, MIL 175/175, Mission 17/17. 로컬 서버에서 1280×720 · 1366×768 · 1920×1080 세 해상도도 각 21/21이었습니다(보고서 12장).

## 전체 흐름 21단계: 21/21 통과

| # | 단계 | 결과 | 화면 |
|---|---|---|---|
| 1 | first screen: datahub | 통과 | [보기](static-full/1366x768-1-first_screen_datahub.png) |
| 2 | first screen: comm | 통과 | [보기](static-full/1366x768-2-first_screen_comm.png) |
| 3 | first screen: can | 통과 | [보기](static-full/1366x768-3-first_screen_can.png) |
| 4 | first screen: arinc429 | 통과 | [보기](static-full/1366x768-4-first_screen_arinc429.png) |
| 5 | first screen: mil1553 | 통과 | [보기](static-full/1366x768-5-first_screen_mil1553.png) |
| 6 | first screen: flight | 통과 | [보기](static-full/1366x768-6-first_screen_flight.png) |
| 7 | RS-232 replay + detection | 통과 | [보기](static-full/1366x768-7-RS_232_replay_detection.png) |
| 8 | RS-232 cause analysis | 통과 | [보기](static-full/1366x768-8-RS_232_cause_analysis.png) |
| 9 | CAN replay + detection | 통과 | [보기](static-full/1366x768-9-CAN_replay_detection.png) |
| 10 | CAN cause analysis | 통과 | [보기](static-full/1366x768-10-CAN_cause_analysis.png) |
| 11 | ARINC 429 replay + injected parity error detection | 통과 | [보기](static-full/1366x768-11-ARINC_429_replay_injected_parity_error_detection.png) |
| 12 | ARINC 429 cause analysis | 통과 | [보기](static-full/1366x768-12-ARINC_429_cause_analysis.png) |
| 13 | MIL-STD-1553B replay + detection | 통과 | [보기](static-full/1366x768-13-MIL_STD_1553B_replay_detection.png) |
| 14 | MIL-STD-1553B cause analysis | 통과 | [보기](static-full/1366x768-14-MIL_STD_1553B_cause_analysis.png) |
| 15 | Flight GCS plays the CAN lab CSV with its play button | 통과 | [보기](static-full/1366x768-15-Flight_GCS_plays_the_CAN_lab_CSV_with_its_play_button.png) |
| 16 | AIS Radar plays the RS-232 lab CSV with its play button | 통과 | [보기](static-full/1366x768-16-AIS_Radar_plays_the_RS_232_lab_CSV_with_its_play_button.png) |
| 17 | Mission Console plays the MIL lab CSV with its play button | 통과 | [보기](static-full/1366x768-17-Mission_Console_plays_the_MIL_lab_CSV_with_its_play_button.png) |
| 18 | RS-232 bit cells + silent error: 0xC3 received as 0x43 and ACCEPTED | 통과 | [보기](static-full/1366x768-18-RS_232_bit_cells_silent_error_0xC3_received_as_0x43_and_ACCEPTED.png) |
| 19 | CAN bit cells with P + silent error (CRC/ACK pass, DATA changed) | 통과 | [보기](static-full/1366x768-19-CAN_bit_cells_with_P_silent_error_CRC_ACK_pass_DATA_changed_.png) |
| 20 | ARINC 429 field bit cells + silent 2-bit DATA error (parity passes) | 통과 | [보기](static-full/1366x768-20-ARINC_429_field_bit_cells_silent_2_bit_DATA_error_parity_passes_.png) |
| 21 | MIL-STD-1553B RT/SA/DATA bit cells + silent error (accepted, value changed) | 통과 | [보기](static-full/1366x768-21-MIL_STD_1553B_RT_SA_DATA_bit_cells_silent_error_accepted_value_changed_.png) |

## 다른 도구 형식 CSV 19단계: 19/19 통과

| # | 단계 | 결과 | 화면 |
|---|---|---|---|
| 1 | RS-232 · NMEA GPS log (not AIS) recognized and replayed | 통과 | [보기](static-external/1366x768-ext-1-RS_232_NMEA_GPS_log_not_AIS_recognized_and_replayed.png) |
| 2 | AIS Radar explains why a GPS log is not AIS traffic | 통과 | [보기](static-external/1366x768-ext-2-AIS_Radar_explains_why_a_GPS_log_is_not_AIS_traffic.png) |
| 3 | CAN · SavvyCAN car ECU log recognized and replayed | 통과 | [보기](static-external/1366x768-ext-3-CAN_SavvyCAN_car_ECU_log_recognized_and_replayed.png) |
| 4 | Flight GCS explains why an ECU log is not flight data | 통과 | [보기](static-external/1366x768-ext-4-Flight_GCS_explains_why_an_ECU_log_is_not_flight_data.png) |
| 5 | CAN · CAN_CANDUMP_vcan.log recognized and replayed | 통과 | [보기](static-external/1366x768-ext-5-CAN_CAN_CANDUMP_vcan_log_recognized_and_replayed.png) |
| 6 | CAN · CAN_HEADERLESS_ECU.csv recognized and replayed | 통과 | [보기](static-external/1366x768-ext-6-CAN_CAN_HEADERLESS_ECU_csv_recognized_and_replayed.png) |
| 7 | Mapping form: wrong protocol is refused, right one is applied | 통과 | [보기](static-external/1366x768-ext-7-Mapping_form_wrong_protocol_is_refused_right_one_is_applied.png) |
| 8 | CAN · CAN_PCAN_VIEW_TRACE.csv recognized automatically and replayed | 통과 | [보기](static-external/1366x768-ext-8-CAN_CAN_PCAN_VIEW_TRACE_csv_recognized_automatically_and_replayed.png) |
| 9 | CAN · CAN_KVASER_EXPORT.csv recognized automatically and replayed | 통과 | [보기](static-external/1366x768-ext-9-CAN_CAN_KVASER_EXPORT_csv_recognized_automatically_and_replayed.png) |
| 10 | CAN · CAN_ECU_KOREAN_HEADER.csv recognized automatically and replayed | 통과 | [보기](static-external/1366x768-ext-10-CAN_CAN_ECU_KOREAN_HEADER_csv_recognized_automatically_and_replayed.png) |
| 11 | RS-232 · terminal log ("Received Data" column) recognized automatically | 통과 | [보기](static-external/1366x768-ext-11-RS_232_terminal_log_Received_Data_column_recognized_automatically.png) |
| 12 | ARINC 429 · ARINC429_FIELD_MONITOR_LOG.csv replayed in the ARINC lab | 통과 | [보기](static-external/1366x768-ext-12-ARINC_429_ARINC429_FIELD_MONITOR_LOG_csv_replayed_in_the_ARINC_lab.png) |
| 13 | ARINC 429 · ARINC429_RAW_WORD_LOG.csv replayed in the ARINC lab | 통과 | [보기](static-external/1366x768-ext-13-ARINC_429_ARINC429_RAW_WORD_LOG_csv_replayed_in_the_ARINC_lab.png) |
| 14 | ARINC 429 · ARINC429_ANALYZER_EXPORT.csv replayed in the ARINC lab | 통과 | [보기](static-external/1366x768-ext-14-ARINC_429_ARINC429_ANALYZER_EXPORT_csv_replayed_in_the_ARINC_lab.png) |
| 15 | ARINC 429 · NASA record is restored after a local CSV | 통과 | [보기](static-external/1366x768-ext-15-ARINC_429_NASA_record_is_restored_after_a_local_CSV.png) |
| 16 | MIL-STD-1553B · bus monitor log replayed in the MIL lab | 통과 | [보기](static-external/1366x768-ext-16-MIL_STD_1553B_bus_monitor_log_replayed_in_the_MIL_lab.png) |
| 17 | Mission Console plays the MIL monitor log from the lab | 통과 | [보기](static-external/1366x768-ext-17-Mission_Console_plays_the_MIL_monitor_log_from_the_lab.png) |
| 18 | MIL-STD-1553B · monitor export ("Command Word 1") recognized automatically | 통과 | [보기](static-external/1366x768-ext-18-MIL_STD_1553B_monitor_export_Command_Word_1_recognized_automatically.png) |
| 19 | Non-protocol CSV stays a generic table with no protocol route | 통과 | [보기](static-external/1366x768-ext-19-Non_protocol_CSV_stays_a_generic_table_with_no_protocol_route.png) |

## ARINC 429 재생, 기록 보관, LIVE

- [ARINC 재생](arinc-and-live/flow-arinc-static.json): NASA 기록 조각을 브라우저에서 풀어 5,000번째 워드로 이동한 뒤 97개 수신, 97개 통과, 오류 0
- [기록 보관](arinc-and-live/flow-arinc-history.txt): 브라우저 저장소(IndexedDB)에 오류 기록 저장·중복·충돌 처리 통과
- [LIVE](arinc-and-live/flow-live-overlay.txt): 서버가 없으면 LIVE 대신 녹화 데모로 안내
