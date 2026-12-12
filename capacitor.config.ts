import { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.soccerpredictor.app',
  appName: 'Soccer Predictor',
  webDir: 'dist',
  server: {
    androidScheme: 'https'
  }
};

config.server = {
  ...config.server,
  url: 'https://ais-dev-y2q2at4vxcyykaf6rqjmhm-107013231145.europe-west2.run.app',
  cleartext: true
};

export default config;
