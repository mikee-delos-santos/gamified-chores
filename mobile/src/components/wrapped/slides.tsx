// The slides of the end-of-year "Wrapped" story (admin-only). Each slide is a full card with
// one bold background color, big type, and a short mount animation, made to be presented on a
// shared screen. The story order and timing live in the screen (app/(admin)/wrapped.tsx);
// this file only knows how to draw one slide.

import { Image } from 'expo-image';
import { Star } from 'lucide-react-native';
import { type ReactNode, useEffect, useState } from 'react';
import { View, type ViewStyle } from 'react-native';

import { AppText } from '@/components/ui/app-text';
import { KidBadge } from '@/components/ui/kid-badge';
import { Pop } from '@/components/ui/pop';
import { WrappedChore, WrappedKid, YearWrapped } from '@/lib/api';
import { Color } from '@/theme/tokens';

export type Slide =
  | { kind: 'intro' }
  | { kind: 'family' }
  | { kind: 'kidIntro'; kid: WrappedKid }
  | { kind: 'kidStats'; kid: WrappedKid }
  | { kind: 'kidFavorites'; kid: WrappedKid }
  | { kind: 'photo'; kid: WrappedKid; chore: WrappedChore; url: string; n: number; of: number }
  | { kind: 'choreList'; kid: WrappedKid }
  | { kind: 'drumroll' }
  | { kind: 'winner'; kids: WrappedKid[] }
  | { kind: 'leaderboard' }
  | { kind: 'christmas' }
  | { kind: 'outro' };

export interface Chapter {
  key: string;
  slides: Slide[];
}

// Photos shown per kid in their highlight reel. Long reels drag on a shared screen, so a kid
// with more photos gets an even sample across the year (always oldest to newest).
const MAX_PHOTOS_PER_KID = 12;

// The whole story: intro, family totals, one chapter per kid (lowest rank first, so the most
// helpful kid is the last one shown), then the reveal.
export function buildChapters(data: YearWrapped): Chapter[] {
  const chapters: Chapter[] = [{ key: 'intro', slides: [{ kind: 'intro' }, { kind: 'family' }] }];

  for (const kid of [...data.kids].reverse()) {
    const slides: Slide[] = [{ kind: 'kidIntro', kid }];
    if (kid.chores_count > 0) {
      slides.push({ kind: 'kidStats', kid }, { kind: 'kidFavorites', kid });
      const photos = kid.chores.flatMap((chore) => chore.photo_urls.map((url) => ({ chore, url })));
      const picked = sampleEvenly(photos, MAX_PHOTOS_PER_KID);
      if (picked.length > 0) {
        picked.forEach((p, i) =>
          slides.push({ kind: 'photo', kid, chore: p.chore, url: p.url, n: i + 1, of: picked.length }),
        );
      } else {
        slides.push({ kind: 'choreList', kid });
      }
    }
    chapters.push({ key: `kid-${kid.id}`, slides });
  }

  const winners = topKids(data.kids);
  const finale: Slide[] = [];
  if (winners.length > 0) finale.push({ kind: 'drumroll' }, { kind: 'winner', kids: winners });
  finale.push({ kind: 'leaderboard' });
  // Close on the Christmas exchange rate, when one is scheduled, to nudge the kids to cash out.
  if (data.christmas_rate) finale.push({ kind: 'christmas' });
  finale.push({ kind: 'outro' });
  chapters.push({ key: 'finale', slides: finale });
  return chapters;
}

// Everyone tied for first: same chore count and same coins (the server's ranking keys).
export function topKids(kids: WrappedKid[]): WrappedKid[] {
  const first = kids[0];
  if (!first || first.chores_count === 0) return [];
  return kids.filter((k) => k.chores_count === first.chores_count && k.coins_earned === first.coins_earned);
}

function sampleEvenly<T>(items: T[], max: number): T[] {
  if (items.length <= max) return items;
  const step = items.length / max;
  return Array.from({ length: max }, (_, i) => items[Math.floor(i * step)]);
}

export function slideImageUrls(slides: Slide[]): string[] {
  return slides.flatMap((s) => (s.kind === 'photo' ? [s.url] : []));
}

// --- Look ---

const W = {
  purple: '#4a1fb8',
  lime: '#d4f75b',
  coral: '#ff5a4e',
  plum: '#1a0b3b',
  teal: '#0f3d3e',
  gold: Color.coinGold,
  cocoa: '#2a1a00',
  indigo: '#1f2a6b',
  night: '#0b0b14',
  blue: Color.primary,
  white: '#ffffff',
  pine: '#0d5c36',
  berry: '#e23b3b',
  snow: '#f4fff8',
};

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const KID_FALLBACK = Color.primary;

// Dark or light text for a kid's card color. Non-hex colors (CSS names) get white text.
function textOn(bg: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(bg);
  if (!m) return W.white;
  const n = parseInt(m[1], 16);
  const lum = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.62 ? W.plum : W.white;
}

function fmtCoins(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

function fmtPeso(n: number): string {
  return `\u20B1${n.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

// "Dec 24-25" from ISO dates in the same month.
function fmtDateSpan(dates: string[]): string {
  const days = dates.map((d) => Number(d.slice(8, 10)));
  const month = MONTHS[Number(dates[0].slice(5, 7)) - 1].slice(0, 3);
  return days.length > 1 ? `${month} ${days[0]}-${days[days.length - 1]}` : `${month} ${days[0]}`;
}

// A number that counts up from 0 when the slide mounts.
function CountUp({ to, decimals = 0, duration = 1200, delay = 300, ...text }: {
  to: number;
  decimals?: number;
  duration?: number;
  delay?: number;
  size: number;
  color: string;
}) {
  const [v, setV] = useState(0);
  useEffect(() => {
    let raf = 0;
    let start = 0;
    const timer = setTimeout(() => {
      const tick = (t: number) => {
        if (!start) start = t;
        const p = Math.min(1, (t - start) / duration);
        setV(to * (1 - Math.pow(1 - p, 3)));
        if (p < 1) raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    }, delay);
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(raf);
    };
  }, [to, duration, delay]);
  return (
    <AppText size={text.size} weight={900} color={text.color} tabular lineHeight={text.size * 1.05}>
      {v.toFixed(decimals)}
    </AppText>
  );
}

// Big soft circles that bleed off the card edges, for the poster look.
function Blobs({ colors }: { colors: [string, string] }) {
  return (
    <>
      <View style={[blob, { width: 340, height: 340, top: -120, right: -140, backgroundColor: colors[0] }]} />
      <View style={[blob, { width: 260, height: 260, bottom: -90, left: -110, backgroundColor: colors[1] }]} />
    </>
  );
}
const blob: ViewStyle = { position: 'absolute', borderRadius: 999, opacity: 0.9 };

function Fill({ bg, children, style }: { bg: string; children: ReactNode; style?: ViewStyle }) {
  return (
    <View style={[{ flex: 1, backgroundColor: bg, overflow: 'hidden' }, style]}>
      {children}
    </View>
  );
}

function Body({
  children,
  center = false,
  bottom = 48,
}: {
  children: ReactNode;
  center?: boolean;
  bottom?: number;
}) {
  return (
    <View
      style={{
        flex: 1,
        // Above the decorative Blobs, which are absolutely positioned.
        zIndex: 1,
        paddingHorizontal: 28,
        paddingTop: 72,
        paddingBottom: bottom,
        justifyContent: 'center',
        alignItems: center ? 'center' : 'flex-start',
        gap: 18,
      }}>
      {children}
    </View>
  );
}

function Stars({ grade, size, color }: { grade: number; size: number; color: string }) {
  return (
    <View style={{ flexDirection: 'row', gap: 4 }}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Star
          key={i}
          size={size}
          color={color}
          fill={i <= grade ? color : 'transparent'}
          strokeWidth={2.4}
        />
      ))}
    </View>
  );
}

// Coins, confetti-style, for the winner slide. Fixed positions so it looks the same each time.
const CONFETTI: { x: number; y: number; s: number; c: string; d: number }[] = [
  { x: 8, y: 10, s: 18, c: W.coral, d: 100 },
  { x: 78, y: 8, s: 26, c: W.purple, d: 250 },
  { x: 60, y: 20, s: 12, c: W.white, d: 400 },
  { x: 20, y: 28, s: 14, c: W.purple, d: 550 },
  { x: 88, y: 34, s: 16, c: W.coral, d: 300 },
  { x: 6, y: 62, s: 22, c: W.white, d: 450 },
  { x: 84, y: 70, s: 20, c: W.purple, d: 200 },
  { x: 30, y: 84, s: 16, c: W.coral, d: 650 },
  { x: 70, y: 90, s: 12, c: W.white, d: 500 },
  { x: 48, y: 6, s: 10, c: W.coral, d: 700 },
];

export function SlideView({ slide, data }: { slide: Slide; data: YearWrapped }) {
  switch (slide.kind) {
    case 'intro':
      return (
        <Fill bg={W.purple}>
          <Blobs colors={[W.coral, W.lime]} />
          <Body>
            <Pop translateY={30}>
              <AppText size={22} weight={800} color={W.lime}>
                Faye Coins
              </AppText>
            </Pop>
            <Pop delay={200} translateY={40}>
              <AppText size={96} weight={900} color={W.white} lineHeight={96}>
                {data.year}
              </AppText>
            </Pop>
            <Pop delay={400} translateY={40}>
              <AppText size={56} weight={900} color={W.lime} lineHeight={58}>
                Wrapped
              </AppText>
            </Pop>
            <Pop delay={900} from={0.9}>
              <AppText size={20} weight={700} color={W.white} lineHeight={28}>
                A whole year of helping around the house. Let&apos;s see who helped the most.
              </AppText>
            </Pop>
          </Body>
        </Fill>
      );

    case 'family':
      return (
        <Fill bg={W.coral}>
          <Blobs colors={[W.gold, W.purple]} />
          <Body>
            <Pop translateY={20}>
              <AppText size={26} weight={800} color={W.plum} lineHeight={32}>
                Together, this family finished
              </AppText>
            </Pop>
            <Pop delay={200} from={0.6}>
              <CountUp to={data.totals.chores} size={120} color={W.white} />
            </Pop>
            <Pop delay={300}>
              <AppText size={30} weight={900} color={W.plum}>
                chores
              </AppText>
            </Pop>
            <Pop delay={1200} translateY={20}>
              <View style={{ gap: 6 }}>
                <AppText size={22} weight={800} color={W.white}>
                  {fmtCoins(data.totals.coins)} coins earned
                </AppText>
                <AppText size={22} weight={800} color={W.white}>
                  {data.totals.photos} proof photos snapped
                </AppText>
              </View>
            </Pop>
          </Body>
        </Fill>
      );

    case 'kidIntro': {
      const bg = slide.kid.color ?? KID_FALLBACK;
      const fg = textOn(bg);
      return (
        <Fill bg={bg}>
          <Blobs colors={['rgba(255,255,255,0.14)', 'rgba(0,0,0,0.12)']} />
          <Body center>
            <Pop translateY={20}>
              <AppText size={22} weight={800} color={fg} center>
                Next up
              </AppText>
            </Pop>
            <Pop delay={250} from={0.3}>
              <KidBadge
                name={slide.kid.name}
                color={W.white}
                photoUrl={slide.kid.photo_url}
                size={200}
                ring={8}
              />
            </Pop>
            <Pop delay={600} translateY={30}>
              <AppText size={72} weight={900} color={fg} center lineHeight={76}>
                {slide.kid.name}
              </AppText>
            </Pop>
            {slide.kid.chores_count === 0 ? (
              <Pop delay={1000}>
                <AppText size={22} weight={700} color={fg} center lineHeight={30}>
                  No chores on the board this year. Warming up for next year!
                </AppText>
              </Pop>
            ) : null}
          </Body>
        </Fill>
      );
    }

    case 'kidStats': {
      const { kid } = slide;
      return (
        <Fill bg={W.teal}>
          <Blobs colors={[kid.color ?? KID_FALLBACK, 'rgba(255,193,43,0.25)']} />
          <Body>
            <Pop translateY={20}>
              <AppText size={26} weight={800} color={W.white} lineHeight={32}>
                {kid.name} finished
              </AppText>
            </Pop>
            <Pop delay={200} from={0.6}>
              <CountUp to={kid.chores_count} size={130} color={W.gold} />
            </Pop>
            <Pop delay={300}>
              <AppText size={30} weight={900} color={W.white}>
                {kid.chores_count === 1 ? 'chore' : 'chores'}
              </AppText>
            </Pop>
            <Pop delay={1100} translateY={20}>
              <View style={{ gap: 10 }}>
                <AppText size={22} weight={800} color={W.white}>
                  and earned {fmtCoins(kid.coins_earned)} coins
                </AppText>
                {kid.average_grade != null ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <Stars grade={Math.round(kid.average_grade)} size={24} color={W.gold} />
                    <AppText size={20} weight={800} color={W.white}>
                      {kid.average_grade.toFixed(1)} average
                    </AppText>
                  </View>
                ) : null}
                {kid.five_star_count > 0 ? (
                  <AppText size={20} weight={700} color={W.white}>
                    {kid.five_star_count} perfect 5-star {kid.five_star_count === 1 ? 'job' : 'jobs'}
                  </AppText>
                ) : null}
              </View>
            </Pop>
          </Body>
        </Fill>
      );
    }

    case 'kidFavorites': {
      const { kid } = slide;
      return (
        <Fill bg={W.gold}>
          <Blobs colors={[W.coral, kid.color ?? KID_FALLBACK]} />
          <Body>
            {kid.top_chore ? (
              <>
                <Pop translateY={20}>
                  <AppText size={22} weight={800} color={W.cocoa}>
                    {kid.name}&apos;s signature chore
                  </AppText>
                </Pop>
                <Pop delay={250} from={0.7}>
                  <AppText size={50} weight={900} color={W.plum} lineHeight={54}>
                    {kid.top_chore.title}
                  </AppText>
                </Pop>
                <Pop delay={500}>
                  <AppText size={22} weight={800} color={W.cocoa}>
                    done {kid.top_chore.count} {kid.top_chore.count === 1 ? 'time' : 'times'}
                  </AppText>
                </Pop>
              </>
            ) : null}
            {kid.busiest_month ? (
              <Pop delay={1300} translateY={20}>
                <View style={{ marginTop: 26, gap: 4 }}>
                  <AppText size={20} weight={800} color={W.cocoa}>
                    Busiest month
                  </AppText>
                  <AppText size={40} weight={900} color={W.white} lineHeight={44}>
                    {MONTHS[kid.busiest_month.month - 1]}
                  </AppText>
                  <AppText size={20} weight={800} color={W.cocoa}>
                    {kid.busiest_month.count} {kid.busiest_month.count === 1 ? 'chore' : 'chores'}
                  </AppText>
                </View>
              </Pop>
            ) : null}
          </Body>
        </Fill>
      );
    }

    case 'photo': {
      const { kid, chore, url } = slide;
      const accent = kid.color ?? KID_FALLBACK;
      const date = new Date(chore.completed_at).toLocaleDateString('en-US', {
        month: 'long',
        day: 'numeric',
      });
      return (
        <Fill bg={W.night}>
          <Image
            source={{ uri: url }}
            style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, opacity: 0.55 }}
            contentFit="cover"
            blurRadius={28}
          />
          <View style={{ flex: 1, paddingHorizontal: 24, paddingTop: 70, paddingBottom: 40, gap: 18 }}>
            <AppText size={16} weight={800} color={W.white} style={{ opacity: 0.85 }}>
              {kid.name}&apos;s highlight reel  {slide.n}/{slide.of}
            </AppText>
            <Pop from={0.85} style={{ flex: 1 }}>
              <View
                style={{
                  flex: 1,
                  borderRadius: 22,
                  borderWidth: 6,
                  borderColor: accent,
                  overflow: 'hidden',
                  backgroundColor: W.night,
                  transform: [{ rotate: slide.n % 2 === 0 ? '1.5deg' : '-1.5deg' }],
                }}>
                <Image source={{ uri: url }} style={{ flex: 1 }} contentFit="cover" transition={200} />
              </View>
            </Pop>
            <Pop delay={250} translateY={20}>
              <View style={{ gap: 6 }}>
                <AppText size={34} weight={900} color={W.white} lineHeight={38} numberOfLines={2}>
                  {chore.title}
                </AppText>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                  <AppText size={18} weight={800} color={W.white} style={{ opacity: 0.85 }}>
                    {date}
                  </AppText>
                  {chore.grade != null ? <Stars grade={chore.grade} size={18} color={W.gold} /> : null}
                </View>
              </View>
            </Pop>
          </View>
        </Fill>
      );
    }

    case 'choreList': {
      const { kid } = slide;
      const recent = kid.chores.slice(-8).reverse();
      return (
        <Fill bg={W.indigo}>
          <Blobs colors={[kid.color ?? KID_FALLBACK, 'rgba(255,255,255,0.08)']} />
          <Body>
            <AppText size={24} weight={900} color={W.lime}>
              {kid.name}&apos;s highlight reel
            </AppText>
            {recent.map((c, i) => (
              <Pop key={c.id} delay={150 + i * 120} translateY={14}>
                <AppText size={22} weight={800} color={W.white} numberOfLines={1}>
                  {c.title}
                </AppText>
              </Pop>
            ))}
          </Body>
        </Fill>
      );
    }

    case 'drumroll':
      return (
        <Fill bg={W.night}>
          <Body center>
            <Pop translateY={20}>
              <AppText size={28} weight={800} color={W.white} center lineHeight={36}>
                And the most helpful kid of {data.year} is...
              </AppText>
            </Pop>
            <Pop delay={900} from={0.2}>
              <View style={{ flexDirection: 'row', gap: 14, marginTop: 20 }}>
                {[0, 1, 2].map((i) => (
                  <Pop key={i} delay={900 + i * 350} from={0}>
                    <View style={{ width: 18, height: 18, borderRadius: 9, backgroundColor: W.gold }} />
                  </Pop>
                ))}
              </View>
            </Pop>
          </Body>
        </Fill>
      );

    case 'winner': {
      const tie = slide.kids.length > 1;
      const top = slide.kids[0];
      return (
        <Fill bg={W.gold}>
          {CONFETTI.map((c, i) => (
            <Pop key={i} delay={600 + c.d} from={0} style={{ position: 'absolute', left: `${c.x}%`, top: `${c.y}%` }}>
              <View style={{ width: c.s, height: c.s, borderRadius: c.s / 2, backgroundColor: c.c }} />
            </Pop>
          ))}
          {/* Leave room at the bottom for the presenter's award button until it's been given. */}
          <Body center bottom={data.award.awarded ? 48 : 130}>
            <Pop translateY={20}>
              <View style={{ backgroundColor: W.plum, borderRadius: 99, paddingVertical: 8, paddingHorizontal: 18 }}>
                <AppText size={16} weight={900} color={W.gold} center>
                  {tie ? 'Most Helpful Kids' : 'Most Helpful Kid'} of {data.year}
                </AppText>
              </View>
            </Pop>
            {tie ? (
              <Pop translateY={20}>
                <AppText size={30} weight={900} color={W.plum} center>
                  It&apos;s a tie!
                </AppText>
              </Pop>
            ) : null}
            <View style={{ flexDirection: 'row', gap: 16 }}>
              {slide.kids.map((k) => (
                <Pop key={k.id} delay={200} from={0.2}>
                  <KidBadge
                    name={k.name}
                    color={k.color ?? W.white}
                    photoUrl={k.photo_url}
                    size={tie ? 150 : 220}
                    ring={10}
                  />
                </Pop>
              ))}
            </View>
            <Pop delay={500} translateY={30}>
              <AppText size={tie ? 48 : 72} weight={900} color={W.plum} center lineHeight={tie ? 52 : 76}>
                {slide.kids.map((k) => k.name).join(' & ')}
              </AppText>
            </Pop>
            <Pop delay={900}>
              <AppText size={22} weight={800} color={W.cocoa} center lineHeight={30}>
                {top.chores_count} chores and {fmtCoins(top.coins_earned)} coins.{'\n'}Thank you for
                helping our home!
              </AppText>
            </Pop>
            {data.award.awarded ? (
              <Pop from={0.2} damping={8}>
                <View
                  style={{
                    backgroundColor: W.purple,
                    borderRadius: 99,
                    paddingVertical: 12,
                    paddingHorizontal: 24,
                    marginTop: 6,
                  }}>
                  <AppText size={30} weight={900} color={W.lime} center>
                    +{data.award.coins} bonus coins!
                  </AppText>
                </View>
              </Pop>
            ) : null}
          </Body>
        </Fill>
      );
    }

    case 'leaderboard': {
      const max = Math.max(1, ...data.kids.map((k) => k.chores_count));
      return (
        <Fill bg={W.purple}>
          <Body>
            <AppText size={30} weight={900} color={W.lime}>
              {data.year} leaderboard
            </AppText>
            {data.kids.map((k, i) => (
              <Pop key={k.id} delay={200 + i * 250} translateY={20} style={{ alignSelf: 'stretch' }}>
                <View style={{ gap: 8, width: '100%' }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                    <AppText size={28} weight={900} color={W.white} tabular>
                      {i + 1}
                    </AppText>
                    <KidBadge name={k.name} color={k.color} photoUrl={k.photo_url} size={48} ring={3} shadow={false} />
                    <View style={{ flex: 1 }}>
                      <AppText size={22} weight={900} color={W.white}>
                        {k.name}
                      </AppText>
                      <AppText size={15} weight={700} color={W.lime}>
                        {k.chores_count} chores, {fmtCoins(k.coins_earned)} coins
                      </AppText>
                    </View>
                  </View>
                  <View style={{ height: 12, borderRadius: 6, backgroundColor: 'rgba(255,255,255,0.18)' }}>
                    <View
                      style={{
                        height: 12,
                        borderRadius: 6,
                        width: `${(k.chores_count / max) * 100}%`,
                        backgroundColor: k.color ?? W.lime,
                      }}
                    />
                  </View>
                </View>
              </Pop>
            ))}
          </Body>
        </Fill>
      );
    }

    case 'christmas': {
      const rate = data.christmas_rate!;
      const savers = data.kids.filter((k) => k.balance > 0);
      return (
        <Fill bg={W.pine}>
          <Blobs colors={[W.berry, 'rgba(255,255,255,0.10)']} />
          <Body>
            <Pop translateY={20}>
              <View style={{ alignSelf: 'flex-start', backgroundColor: W.berry, borderRadius: 99, paddingVertical: 6, paddingHorizontal: 14 }}>
                <AppText size={16} weight={900} color={W.white}>
                  Christmas special
                </AppText>
              </View>
            </Pop>
            <Pop delay={200} translateY={20}>
              <AppText size={24} weight={800} color={W.snow}>
                {fmtDateSpan(rate.dates)} only
              </AppText>
            </Pop>
            <Pop delay={400} from={0.5}>
              <AppText size={58} weight={900} color={W.gold} lineHeight={62}>
                1 coin = {fmtPeso(rate.peso_per_coin)}
              </AppText>
            </Pop>
            {savers.length > 0 ? (
              <Pop delay={1000} translateY={20} style={{ alignSelf: 'stretch' }}>
                <View style={{ gap: 10, marginTop: 6 }}>
                  <AppText size={18} weight={800} color={W.snow}>
                    If you cash out today:
                  </AppText>
                  {savers.map((k) => (
                    <View key={k.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <KidBadge name={k.name} color={k.color} photoUrl={k.photo_url} size={40} ring={3} shadow={false} />
                      <AppText size={20} weight={900} color={W.white} style={{ flex: 1 }}>
                        {k.name}
                      </AppText>
                      <AppText size={22} weight={900} color={W.gold} tabular>
                        {fmtPeso(Math.round(k.balance * rate.peso_per_coin * 100) / 100)}
                      </AppText>
                    </View>
                  ))}
                </View>
              </Pop>
            ) : null}
            <Pop delay={1600}>
              <AppText size={18} weight={800} color={W.snow} lineHeight={26}>
                Open Faye Coins, go to Bank and tap Cash out before the 26th!
              </AppText>
            </Pop>
          </Body>
        </Fill>
      );
    }

    case 'outro':
      return (
        <Fill bg={W.blue}>
          <Blobs colors={[W.lime, W.purple]} />
          <Body>
            <Pop translateY={30}>
              <AppText size={48} weight={900} color={W.white} lineHeight={52}>
                Thank you for an amazing {data.year}!
              </AppText>
            </Pop>
            <Pop delay={600} translateY={20}>
              <AppText size={22} weight={800} color={W.lime} lineHeight={30}>
                See you in {data.year + 1}.
              </AppText>
            </Pop>
          </Body>
        </Fill>
      );
  }
}
