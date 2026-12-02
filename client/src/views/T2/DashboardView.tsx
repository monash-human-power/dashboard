import React from 'react';
import RaceTrackMap from 'components/T2/dashboard/RaceTrackMap';
import RacePanel from 'components/T2/dashboard/RacePanel';
import { RaceProvider } from 'components/T2/dashboard/RaceContext';
import VideoFeed from 'components/T2/dashboard/VideoFeed';
import ConnectionStatus from 'components/T2/dashboard/ConnectionStatus';
import SensorReadings from 'components/T2/dashboard/SensorReadings';
import PitControl from 'components/T2/dashboard/PitControl';
import DataDisplay from 'components/T2/dashboard/DataDisplay';
import SavedSessions from 'components/T2/dashboard/SavedSessions';
import RiderRankings from 'components/T2/statistics/RiderRankings';
import { LapProvider } from 'components/T2/LapContext';
import {
  SessionHistoryProvider,
  useSessionHistory,
} from 'components/T2/SessionHistory';
import styles from './DashboardView.module.css';

function DashboardContent(): JSX.Element {
  const { session, revision } = useSessionHistory();
  return (
    <LapProvider key={`${session || 'live'}-${revision}`}>
      <RaceProvider><main className={styles.dashboard}>
        <div className={styles.heading}>
          <div>
            <p style={{ fontSize: 11, letterSpacing: 2, color: '#568445', fontWeight: 700, marginBottom: 6 }}>MONASH HUMAN POWER | LIVE OPERATIONS</p>
            <h1>T2 Pit Wall</h1>
          </div>
          <SavedSessions />
        </div>
        <ConnectionStatus />
        <PitControl live={!session} />
        {!session && <SensorReadings />}
        <div className={styles.overview}>
          <div className={`${styles.column} ${styles.mapColumn}`}>
            <section className={styles.mapCard} aria-label="Track map">
              <div className={styles.cardHeader}>
                <div>
                  <h2>Casey Fields start/finish</h2>
                  <p>
                    Place one timing line across the straight. Phone GPS drives race timing.
                  </p>
                </div>
                <span className={styles.badge}>
                  {session ? 'Saved session' : 'Live view'}
                </span>
              </div>
              <div>
                <RaceTrackMap />
              </div>
            </section>
            <section className={styles.panel}>
              <div className={styles.cardHeader}>
                <div>
                  <h2>Front camera</h2>
                  <p>On-board view</p>
                </div>
              </div>
              <div className={styles.video}>
                <VideoFeed />
              </div>
            </section>
            <section className={styles.panel} aria-label="Rear camera">
              <div className={styles.cardHeader}><div><h2>Rear camera</h2><p>Connect the second camera in Webcam mode</p></div></div>
              <div className={styles.video}><VideoFeed path="t2/rear" /></div>
            </section>
          </div>
          <div className={styles.column}>
            <section
              className={styles.analytics}
              aria-label="Telemetry and lap timing"
            >
              <RacePanel />
            </section>
            <RiderRankings />
            <section className={styles.panel}>
              <div className={styles.cardHeader}>
                <div>
                  <h2>Session details</h2>
                  <p>Connection status and latest readings</p>
                </div>
              </div>
              <div className={styles.details}>
                <DataDisplay />
              </div>
            </section>
          </div>
        </div>
      </main></RaceProvider>
    </LapProvider>
  );
}
export default function DashboardView(): JSX.Element {
  return (
    <SessionHistoryProvider>
      <DashboardContent />
    </SessionHistoryProvider>
  );
}
