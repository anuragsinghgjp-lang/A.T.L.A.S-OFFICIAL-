import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Cloud,
  Cpu,
  HardDrive,
  Laptop,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Globe,
  Clock,
  Sparkles,
} from 'lucide-react';
import { api } from '../api';
import type { ActionLogItem, AtlasSettings, DeviceItem, SystemInfo, WeatherData } from '../types';

interface HudPanelsProps {
  settings: AtlasSettings | null;
  onUpdateSettings: (patch: Partial<AtlasSettings>) => void;
  active: boolean;
}

function RadialGauge({ value, label, sub }: { value: number; label: string; sub: string }) {
  const pct = Math.max(0, Math.min(100, Math.round(value)));
  const radius = 26;
  const circ = 2 * Math.PI * radius;
  const offset = circ - (pct / 100) * circ;

  return (
    <div className="flex flex-col items-center">
      <div className="relative flex h-16 w-16 items-center justify-center">
        <svg viewBox="0 0 64 64" className="h-full w-full -rotate-90">
          <circle cx="32" cy="32" r={radius} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="4.5" />
          <circle
            cx="32"
            cy="32"
            r={radius}
            fill="none"
            stroke="#E32636"
            strokeWidth="4.5"
            strokeLinecap="round"
            strokeDasharray={circ}
            strokeDashoffset={offset}
            style={{ transition: 'stroke-dashoffset 500ms ease-out', filter: 'drop-shadow(0 0 4px rgba(227,38,54,0.55))' }}
          />
        </svg>
        <span className="font-mono text-xs font-semibold text-white">{pct}%</span>
      </div>
      <span className="mt-1 font-mono text-[10px] uppercase tracking-[0.16em] text-white/85">{label}</span>
      <span className="text-[10px] text-[#9A9EA8]">{sub}</span>
    </div>
  );
}

function formatUptime(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function formatTimeShort(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function HudPanels({ settings, onUpdateSettings, active }: HudPanelsProps) {
  const [now, setNow] = useState(() => new Date());
  const [system, setSystem] = useState<SystemInfo | null>(null);
  const [devices, setDevices] = useState<DeviceItem[]>([]);
  const [logs, setLogs] = useState<ActionLogItem[]>([]);
  const [weather, setWeather] = useState<WeatherData | null>(null);
  const [weatherError, setWeatherError] = useState<string | null>(null);
  const [loadingWeather, setLoadingWeather] = useState(false);

  // Live clock tick (lightweight 1s interval)
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  const loadTelemetry = useCallback(async () => {
    try {
      const [sysRes, devRes, logRes] = await Promise.all([
        api.getSystem(),
        api.getDevices(),
        api.getActionLogs(6),
      ]);
      setSystem(sysRes.system);
      setDevices(devRes.devices);
      setLogs(logRes.logs);
    } catch {
      // Leave last known values gracefully
    }
  }, []);

  const loadWeather = useCallback(async (useGeo = false) => {
    setLoadingWeather(true);
    setWeatherError(null);
    try {
      let lat: number | undefined;
      let lon: number | undefined;
      if (useGeo && typeof navigator !== 'undefined' && navigator.geolocation) {
        try {
          const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
            navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 4500 });
          });
          lat = pos.coords.latitude;
          lon = pos.coords.longitude;
        } catch {
          // Fall back to default weather location
        }
      }
      const data = await api.getWeather(lat, lon);
      setWeather(data);
    } catch {
      setWeatherError('Weather offline');
    } finally {
      setLoadingWeather(false);
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    loadTelemetry();
    const timer = setInterval(loadTelemetry, 15_000);
    return () => clearInterval(timer);
  }, [active, loadTelemetry]);

  useEffect(() => {
    if (!active || weather) return;
    loadWeather(false);
  }, [active, weather, loadWeather]);

  const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const dateStr = now.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });

  return (
    <div className="space-y-3 pb-4">
      {/* Date & Time HUD */}
      <div className="hud-panel rounded-xl p-3.5">
        <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-[0.2em] text-[#E32636]">
          <span className="flex items-center gap-1.5">
            <Clock className="h-3 w-3" /> Chronometer
          </span>
          <span className="text-[#9A9EA8]">{Intl.DateTimeFormat().resolvedOptions().timeZone.split('/').pop()}</span>
        </div>
        <div className="hud-neon-divider my-2" />
        <div className="font-mono text-2xl font-semibold tracking-wider text-white">{timeStr}</div>
        <div className="mt-0.5 text-[11px] text-[#9A9EA8]">{dateStr}</div>
      </div>

      {/* System Status + AI Provider / Model */}
      <div className="hud-panel rounded-xl p-3.5 space-y-2.5">
        <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-[0.2em] text-[#E32636]">
          <span className="flex items-center gap-1.5">
            <ShieldCheck className="h-3 w-3" /> System Status
          </span>
          <span className="inline-flex items-center gap-1.5 text-emerald-400">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
            ONLINE
          </span>
        </div>
        <div className="hud-neon-divider" />

        <div className="grid grid-cols-2 gap-2 text-[11px]">
          <div className="rounded-lg bg-white/[0.03] px-2.5 py-2 border border-white/[0.05]">
            <div className="text-[10px] uppercase tracking-wider text-[#9A9EA8]">Provider</div>
            <div className="mt-0.5 font-mono text-white">
              {settings?.aiProvider === 'local' ? 'LOCAL AI' : 'GEMINI'}
            </div>
          </div>
          <div className="rounded-lg bg-white/[0.03] px-2.5 py-2 border border-white/[0.05]">
            <div className="text-[10px] uppercase tracking-wider text-[#9A9EA8]">Uptime</div>
            <div className="mt-0.5 font-mono text-white">
              {system ? formatUptime(system.processUptimeSeconds) : '—'}
            </div>
          </div>
        </div>

        <div className="space-y-1">
          <label className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-[#9A9EA8]">
            <Sparkles className="h-2.5 w-2.5 text-[#E32636]" /> Active Model
          </label>
          <select
            value={settings?.aiModel || 'gemini-3.5-flash-lite'}
            onChange={(e) => onUpdateSettings({ aiModel: e.target.value, aiProvider: 'gemini' })}
            className="w-full rounded-lg border border-white/[0.1] bg-[#08090c] px-2.5 py-1.5 font-mono text-[11px] text-white focus:border-[#E32636] focus:outline-none"
          >
            <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite (Fast)</option>
            <option value="gemini-helium">gemini-helium (Deep)</option>
          </select>
        </div>
      </div>

      {/* CPU & RAM Monitoring */}
      <div className="hud-panel rounded-xl p-3.5">
        <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-[0.2em] text-[#E32636]">
          <span className="flex items-center gap-1.5">
            <Cpu className="h-3 w-3" /> Compute Load
          </span>
          <button
            type="button"
            onClick={loadTelemetry}
            aria-label="Refresh telemetry"
            className="text-[#9A9EA8] hover:text-white transition-colors"
          >
            <RefreshCw className="h-3 w-3" />
          </button>
        </div>
        <div className="hud-neon-divider my-2" />
        <div className="grid grid-cols-2 gap-2 pt-1">
          <RadialGauge
            value={system?.cpuUsedPercent ?? 0}
            label="CPU"
            sub={system ? `${system.cpuCores} cores` : '—'}
          />
          <RadialGauge
            value={system?.memoryUsedPercent ?? 0}
            label="RAM"
            sub={system ? `${Math.round(system.memoryTotalMB / 1024)} GB` : '—'}
          />
        </div>
        {system && (
          <div className="mt-2.5 flex items-center justify-between text-[10px] font-mono text-[#9A9EA8]">
            <span className="flex items-center gap-1">
              <HardDrive className="h-3 w-3" /> {system.databaseEngine}
            </span>
            <span>{system.platform}</span>
          </div>
        )}
      </div>

      {/* Weather HUD */}
      <div className="hud-panel rounded-xl p-3.5">
        <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-[0.2em] text-[#E32636]">
          <span className="flex items-center gap-1.5">
            <Cloud className="h-3 w-3" /> Weather
          </span>
          <button
            type="button"
            onClick={() => loadWeather(true)}
            disabled={loadingWeather}
            title="Use local location"
            aria-label="Locate weather"
            className="text-[#9A9EA8] hover:text-white transition-colors disabled:opacity-40"
          >
            <MapPin className="h-3 w-3" />
          </button>
        </div>
        <div className="hud-neon-divider my-2" />
        {weather ? (
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="font-mono text-2xl font-semibold text-white">
                {weather.temperatureC !== null ? `${Math.round(weather.temperatureC)}°C` : '—'}
              </div>
              <div className="text-[11px] text-[#9A9EA8]">
                {weather.condition} · {weather.location}
              </div>
            </div>
            <div className="text-right text-[10px] font-mono text-[#9A9EA8] space-y-0.5">
              <div>H: {weather.humidity ?? '—'}%</div>
              <div>W: {weather.windKmh !== null ? `${Math.round(weather.windKmh)} km/h` : '—'}</div>
            </div>
          </div>
        ) : (
          <div className="text-xs text-[#9A9EA8]">{weatherError || 'Loading weather...'}</div>
        )}
      </div>

      {/* Connected Devices */}
      <div className="hud-panel rounded-xl p-3.5">
        <div className="flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-[0.2em] text-[#E32636]">
          <Activity className="h-3 w-3" /> Connected Devices
        </div>
        <div className="hud-neon-divider my-2" />
        <div className="space-y-1.5">
          {devices.length === 0 ? (
            <div className="text-[11px] text-[#9A9EA8]">No devices registered.</div>
          ) : (
            devices.map((d) => {
              const Icon = d.platform === 'android' ? Smartphone : d.platform === 'windows' ? Laptop : Globe;
              const online = d.status === 'online';
              return (
                <div key={d.id} className="flex items-center justify-between gap-2 text-[11px]">
                  <div className="flex min-w-0 items-center gap-2 text-white/85">
                    <Icon className={`h-3.5 w-3.5 shrink-0 ${online ? 'text-[#E32636]' : 'text-[#9A9EA8]/60'}`} />
                    <span className="truncate">{d.name}</span>
                  </div>
                  <span
                    className={`h-1.5 w-1.5 rounded-full shrink-0 ${online ? 'bg-emerald-400' : 'bg-white/20'}`}
                    title={online ? 'Online' : 'Offline'}
                  />
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Recent Activities */}
      <div className="hud-panel rounded-xl p-3.5">
        <div className="flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-[0.2em] text-[#E32636]">
          <Activity className="h-3 w-3" /> Recent Activities
        </div>
        <div className="hud-neon-divider my-2" />
        <div className="space-y-2 max-h-36 overflow-y-auto pr-1">
          {logs.length === 0 ? (
            <div className="text-[11px] text-[#9A9EA8]">No recent activity recorded.</div>
          ) : (
            logs.slice(0, 5).map((log) => (
              <div key={log.id} className="border-l border-[#E32636]/40 pl-2 text-[11px] leading-snug">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-white/85">{log.summary}</span>
                  <span className="shrink-0 font-mono text-[9px] text-[#9A9EA8]">
                    {formatTimeShort(log.createdAt)}
                  </span>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
