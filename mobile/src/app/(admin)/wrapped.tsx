import { Image } from 'expo-image';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ChevronLeft, ChevronRight, Maximize, Music, Pause, Play, Volume2, VolumeX, X } from 'lucide-react-native';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, useWindowDimensions, View } from 'react-native';

import { AppText } from '@/components/ui/app-text';
import { buildChapters, slideImageUrls, SlideView } from '@/components/wrapped/slides';
import { awardYearWrapped, getYearWrapped, YearWrapped } from '@/lib/api';
import { useSession } from '@/lib/session';
import { type MusicScene, WrappedMusic } from '@/lib/wrapped-music';

// Every slide is laid out on a 390pt-wide phone canvas and scaled to fit, so the same story
// looks right on a phone and when it is screen-shared from a laptop.
const DESIGN_WIDTH = 390;
const PHOTO_MS = 3500;

// The end-of-year recap, presented like a story: tap the right side (or press the right arrow
// or space) to go forward, the left side (or left arrow) to go back. Photo slides advance by
// themselves; hold the screen or press P to pause. Background music (web only) starts on the
// first tap or key press, since browsers block sound until then; M mutes it. Admin-only by living in the (admin) group.
export default function WrappedScreen() {
  const router = useRouter();
  const { token } = useSession();
  const { year } = useLocalSearchParams<{ year?: string }>();
  const { width: winW, height: winH } = useWindowDimensions();

  const [data, setData] = useState<YearWrapped | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  // True only while a finger is holding the slide, so letting go doesn't undo a P-key pause.
  const holding = useRef(false);
  const holdStart = useCallback(() => {
    holding.current = true;
    setPaused(true);
  }, []);
  const holdEnd = useCallback(() => {
    if (!holding.current) return;
    holding.current = false;
    setPaused(false);
  }, []);

  // One music engine for the life of the screen; web only (it needs Web Audio).
  const music = useMemo(() => (WrappedMusic.supported() ? new WrappedMusic() : null), []);
  const [musicOn, setMusicOn] = useState(true);
  const [songName, setSongName] = useState<string | null>(null);
  useEffect(() => () => music?.stop(), [music]);

  // Any presenter interaction counts as the gesture that unlocks audio.
  const wake = useCallback(() => music?.start(), [music]);

  const toggleMusic = useCallback(() => {
    if (!music) return;
    music.start();
    setMusicOn((on) => {
      music.setMuted(on);
      return !on;
    });
  }, [music]);

  // Let a grown-up play their own song from this device instead of the built-in loop.
  const pickSong = useCallback(() => {
    if (!music || Platform.OS !== 'web') return;
    music.start();
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'audio/*';
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      music.useSongFile(file);
      setSongName(file.name.replace(/\.[^.]+$/, ''));
    };
    input.click();
  }, [music]);

  const resetToBuiltInMusic = useCallback(() => {
    music?.useBuiltIn();
    setSongName(null);
  }, [music]);

  // The live award: the presenter taps the button on the winner slide and the coins land.
  const [awarding, setAwarding] = useState(false);
  const [awardError, setAwardError] = useState<string | null>(null);
  const giveAward = useCallback(async () => {
    if (!token || !data || awarding) return;
    music?.start();
    setAwarding(true);
    setAwardError(null);
    try {
      setData(await awardYearWrapped(token, data.year));
      music?.celebrate();
    } catch {
      setAwardError('Hindi naibigay ang award. Subukan ulit.');
    } finally {
      setAwarding(false);
    }
  }, [token, data, awarding, music]);

  useEffect(() => {
    if (!token) return;
    getYearWrapped(token, year ? Number(year) : undefined)
      .then(setData)
      .catch(() => setError('Hindi ma-load ang recap ng taon.'));
  }, [token, year]);

  const chapters = useMemo(() => (data ? buildChapters(data) : []), [data]);
  const flat = useMemo(
    () => chapters.flatMap((c, ci) => c.slides.map((slide, si) => ({ slide, ci, si }))),
    [chapters],
  );

  // Warm the image cache so the highlight reels don't pop in mid-presentation.
  useEffect(() => {
    const urls = slideImageUrls(flat.map((f) => f.slide));
    if (urls.length) Image.prefetch(urls).catch(() => {});
  }, [flat]);

  const close = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/(admin)/(tabs)/kids');
  }, [router]);

  const advance = useCallback(
    () => setIndex((i) => Math.min(i + 1, Math.max(flat.length - 1, 0))),
    [flat.length],
  );
  const next = useCallback(() => {
    wake();
    advance();
  }, [wake, advance]);
  const prev = useCallback(() => {
    wake();
    setIndex((i) => Math.max(i - 1, 0));
  }, [wake]);

  const current = flat[index];

  // Hand the uploaded soundtrack to the engine once the recap is in.
  useEffect(() => {
    if (!music || !data) return;
    music.setTracks({
      backgroundUrl: data.music.background_url,
      drumrollUrl: data.music.drumroll_url,
      kidSongs: Object.fromEntries(data.kids.map((k) => [k.id, k.song_url])),
    });
  }, [music, data]);

  // The music follows the story: each kid's chapter plays their song, the drumroll plays before
  // the winner, the winner gets their own song, and everything else plays the background track.
  const scene: MusicScene | null = useMemo(() => {
    const slide = current?.slide;
    if (!slide) return null;
    switch (slide.kind) {
      case 'kidIntro':
      case 'kidStats':
      case 'kidFavorites':
      case 'photo':
      case 'choreList':
        return { kind: 'kid', id: slide.kid.id };
      case 'drumroll':
        return { kind: 'drumroll' };
      case 'winner':
        return { kind: 'winner', id: slide.kids[0].id };
      default:
        return { kind: 'background' };
    }
  }, [current]);
  const sceneKey = scene ? `${scene.kind}:${'id' in scene ? scene.id : ''}` : '';
  useEffect(() => {
    if (music && scene) music.setScene(scene);
    // Only react when the scene actually changes, not on every slide within it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [music, sceneKey]);

  // Photo slides play on their own unless paused.
  useEffect(() => {
    if (!current || current.slide.kind !== 'photo' || paused) return;
    const t = setTimeout(advance, PHOTO_MS);
    return () => clearTimeout(t);
  }, [current, paused, advance]);

  // Presenter keys on web (laptop screen share).
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        next();
      } else if (e.key === 'ArrowLeft') {
        prev();
      } else if (e.key === 'p' || e.key === 'P') {
        setPaused((p) => !p);
      } else if (e.key === 'f' || e.key === 'F') {
        wake();
        toggleFullscreen();
      } else if (e.key === 'm' || e.key === 'M') {
        toggleMusic();
      } else if (e.key === 'Escape' && !document.fullscreenElement) {
        close();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [next, prev, close, wake, toggleMusic]);

  // A portrait story card: the full screen on a phone, a centered 9:16 card on a wide screen.
  const landscape = winW > winH * 0.8;
  const cardH = landscape ? winH - 32 : winH;
  const cardW = landscape ? Math.min(winW, cardH * (9 / 16)) : winW;
  const scale = cardW / DESIGN_WIDTH;
  const designH = cardH / scale;

  return (
    <View style={{ flex: 1, backgroundColor: '#05050a', alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          width: cardW,
          height: cardH,
          borderRadius: landscape ? 28 : 0,
          overflow: 'hidden',
          backgroundColor: '#0b0b14',
        }}>
        {!data || !current ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24 }}>
            {error ? (
              <>
                <AppText size={18} weight={800} color="#ffffff" center>
                  {error}
                </AppText>
                <Pressable onPress={close}>
                  <AppText size={16} weight={800} color="#d4f75b">
                    Bumalik
                  </AppText>
                </Pressable>
              </>
            ) : (
              <ActivityIndicator color="#ffffff" />
            )}
          </View>
        ) : (
          <View
            style={{
              position: 'absolute',
              width: DESIGN_WIDTH,
              height: designH,
              left: (cardW - DESIGN_WIDTH) / 2,
              top: (cardH - designH) / 2,
              transform: [{ scale }],
            }}>
            {/* key remounts the slide so its entrance animation replays on every visit. */}
            <View key={index} style={{ flex: 1 }}>
              <SlideView slide={current.slide} data={data} />
            </View>

            {/* Tap zones: left third goes back, the rest goes forward; hold to pause. */}
            <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, flexDirection: 'row' }}>
              <Pressable
                style={{ flex: 1 }}
                onPress={prev}
                onLongPress={holdStart}
                onPressOut={holdEnd}
              />
              <Pressable
                style={{ flex: 2 }}
                onPress={next}
                onLongPress={holdStart}
                onPressOut={holdEnd}
              />
            </View>

            {/* The award button sits above the tap zones so tapping it doesn't change slides. */}
            {current.slide.kind === 'winner' && !data.award.awarded ? (
              <View style={{ position: 'absolute', left: 24, right: 24, bottom: 36, alignItems: 'center', gap: 8 }}>
                <Pressable
                  onPress={giveAward}
                  disabled={awarding}
                  accessibilityLabel="Give the award"
                  style={{
                    backgroundColor: '#4a1fb8',
                    borderRadius: 99,
                    paddingVertical: 16,
                    paddingHorizontal: 28,
                    borderBottomWidth: 5,
                    borderBottomColor: '#2e1275',
                    opacity: awarding ? 0.7 : 1,
                  }}>
                  <AppText size={20} weight={900} color="#d4f75b" center>
                    {awarding
                      ? 'Ibinibigay...'
                      : `Ibigay kay ${current.slide.kids.map((k) => k.name).join(' at ')} ang ${data.award.coins} coins`}
                  </AppText>
                </Pressable>
                {awardError ? (
                  <AppText size={13} weight={800} color="#2a1a00">
                    {awardError}
                  </AppText>
                ) : null}
              </View>
            ) : null}

            {/* Progress: one segment per chapter (intro, each kid, finale). */}
            <View style={{ position: 'absolute', top: 14, left: 14, right: 14, gap: 10 }}>
              <View style={{ flexDirection: 'row', gap: 4 }}>
                {chapters.map((c, ci) => {
                  const fill =
                    ci < current.ci ? 1 : ci > current.ci ? 0 : (current.si + 1) / c.slides.length;
                  return (
                    <View
                      key={c.key}
                      style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.3)' }}>
                      <View
                        style={{ width: `${fill * 100}%`, height: 4, borderRadius: 2, backgroundColor: '#ffffff' }}
                      />
                    </View>
                  );
                })}
              </View>
              <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 6 }}>
                {current.slide.kind === 'photo' ? (
                  <IconButton onPress={() => setPaused((p) => !p)} label={paused ? 'Play' : 'Pause'}>
                    {paused ? <Play size={18} color="#fff" /> : <Pause size={18} color="#fff" />}
                  </IconButton>
                ) : null}
                {music ? (
                  <>
                    <IconButton onPress={pickSong} label="Pick a song">
                      <Music size={18} color="#fff" />
                    </IconButton>
                    <IconButton onPress={toggleMusic} label={musicOn ? 'Mute music' : 'Play music'}>
                      {musicOn ? <Volume2 size={18} color="#fff" /> : <VolumeX size={18} color="#fff" />}
                    </IconButton>
                  </>
                ) : null}
                {Platform.OS === 'web' ? (
                  <IconButton
                    onPress={() => {
                      wake();
                      toggleFullscreen();
                    }}
                    label="Full screen">
                    <Maximize size={18} color="#fff" />
                  </IconButton>
                ) : null}
                <IconButton onPress={close} label="Close">
                  <X size={20} color="#fff" />
                </IconButton>
              </View>
              {/* Before the show starts, say what will play and how to change it. */}
              {music && index === 0 ? (
                <View style={{ alignItems: 'flex-end' }}>
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 8,
                      maxWidth: 320,
                      backgroundColor: 'rgba(0,0,0,0.32)',
                      borderRadius: 99,
                      paddingVertical: 6,
                      paddingHorizontal: 12,
                    }}>
                    <Music size={14} color="#d4f75b" />
                    <AppText size={12} weight={800} color="#ffffff" numberOfLines={1} style={{ flexShrink: 1 }}>
                      {songName ?? 'I-tap ang nota para pumili ng sariling kanta'}
                    </AppText>
                    {songName ? (
                      <Pressable onPress={resetToBuiltInMusic} hitSlop={8} accessibilityLabel="Use built-in music">
                        <X size={14} color="#ffffff" />
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              ) : null}
            </View>
          </View>
        )}
      </View>

      {/* Presenter arrows beside the card on a wide screen. */}
      {landscape && data ? (
        <>
          <SideArrow side="left" onPress={prev} disabled={index === 0}>
            <ChevronLeft size={28} color="#fff" />
          </SideArrow>
          <SideArrow side="right" onPress={next} disabled={index >= flat.length - 1}>
            <ChevronRight size={28} color="#fff" />
          </SideArrow>
        </>
      ) : null}
    </View>
  );
}

function toggleFullscreen() {
  if (Platform.OS !== 'web') return;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else document.documentElement.requestFullscreen().catch(() => {});
}

function IconButton({ onPress, label, children }: { onPress: () => void; label: string; children: ReactNode }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityLabel={label}
      hitSlop={6}
      style={{
        width: 34,
        height: 34,
        borderRadius: 17,
        backgroundColor: 'rgba(0,0,0,0.28)',
        alignItems: 'center',
        justifyContent: 'center',
      }}>
      {children}
    </Pressable>
  );
}

function SideArrow({
  side,
  onPress,
  disabled,
  children,
}: {
  side: 'left' | 'right';
  onPress: () => void;
  disabled: boolean;
  children: ReactNode;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={{
        position: 'absolute',
        [side]: 32,
        width: 56,
        height: 56,
        borderRadius: 28,
        backgroundColor: 'rgba(255,255,255,0.12)',
        alignItems: 'center',
        justifyContent: 'center',
        opacity: disabled ? 0.3 : 1,
      }}>
      {children}
    </Pressable>
  );
}
