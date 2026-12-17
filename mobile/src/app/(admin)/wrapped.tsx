import { Image } from 'expo-image';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ChevronLeft, ChevronRight, Maximize, Pause, Play, X } from 'lucide-react-native';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, useWindowDimensions, View } from 'react-native';

import { AppText } from '@/components/ui/app-text';
import { buildChapters, slideImageUrls, SlideView } from '@/components/wrapped/slides';
import { getYearWrapped, YearWrapped } from '@/lib/api';
import { useSession } from '@/lib/session';

// Every slide is laid out on a 390pt-wide phone canvas and scaled to fit, so the same story
// looks right on a phone and when it is screen-shared from a laptop.
const DESIGN_WIDTH = 390;
const PHOTO_MS = 3500;

// The end-of-year recap, presented like a story: tap the right side (or press the right arrow
// or space) to go forward, the left side (or left arrow) to go back. Photo slides advance by
// themselves; hold the screen or press P to pause. Admin-only by living in the (admin) group.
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

  useEffect(() => {
    if (!token) return;
    getYearWrapped(token, year ? Number(year) : undefined)
      .then(setData)
      .catch(() => setError('Could not load the year recap.'));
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

  const next = useCallback(() => setIndex((i) => Math.min(i + 1, Math.max(flat.length - 1, 0))), [flat.length]);
  const prev = useCallback(() => setIndex((i) => Math.max(i - 1, 0)), []);

  const current = flat[index];

  // Photo slides play on their own unless paused.
  useEffect(() => {
    if (!current || current.slide.kind !== 'photo' || paused) return;
    const t = setTimeout(next, PHOTO_MS);
    return () => clearTimeout(t);
  }, [current, paused, next]);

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
        toggleFullscreen();
      } else if (e.key === 'Escape' && !document.fullscreenElement) {
        close();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [next, prev, close]);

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
                    Go back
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
                {Platform.OS === 'web' ? (
                  <IconButton onPress={toggleFullscreen} label="Full screen">
                    <Maximize size={18} color="#fff" />
                  </IconButton>
                ) : null}
                <IconButton onPress={close} label="Close">
                  <X size={20} color="#fff" />
                </IconButton>
              </View>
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
