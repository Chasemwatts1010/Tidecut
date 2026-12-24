// "Hunters' finds here": what other Tidecut hunters shared near this beach in the last 30 days.
// A quiet beach falls back to the wider area (25 miles, 90 days) so early users still see something.
// Pro sees the finds (photo, what it was, the conditions); free users see how many, and a teaser.

import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Image, Modal, Platform, Pressable, StyleSheet, View } from 'react-native';

import { useAppState } from '../lib/AppState';
import { useAuth } from '../lib/account/AuthContext';
import {
  agoLabel, blockAuthor, categoryIcon, categoryLabel, categorySummary, communityPhotoSource, getCommunityFinds,
  getCommunitySummary, isProRequired, milesAwayLabel, scopePlace, reportCommunityFind, type CommunityFind, type CommunitySummary,
} from '../lib/community';
import { formatDepth } from '../lib/finds/geo';
import { formatHeight } from '../lib/forecast';
import { lowTideOffset } from '../lib/insights';
import { openPaywall } from '../lib/pro/openPaywall';
import { usePro } from '../lib/pro/ProContext';
import { FONTS, Text } from './Text';
import { SceneBanner } from './BeachScene';
import { Card, ScoreBadge, scoreNeon, useNow, usePalette } from './ui';
import { t } from '../lib/i18n';

const SHOW_FIRST = 5;

export function CommunityFinds({ beachId }: { beachId: string }) {
  const p = usePalette();
  const { isPro } = usePro();
  const { token } = useAuth();
  const { settings } = useAppState();
  const url = settings.backendUrl;
  const now = useNow();

  const [summary, setSummary] = useState<CommunitySummary | null>(null);
  const [finds, setFinds] = useState<CommunityFind[] | null>(null);
  const [locked, setLocked] = useState(!isPro);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [showAll, setShowAll] = useState(false);
  const [viewing, setViewing] = useState<CommunityFind | null>(null);

  // Fetch the summary, then (for Pro) the finds. Pure, so the effect can apply the result.
  const fetchAll = useCallback(async (): Promise<{ summary: CommunitySummary; finds: CommunityFind[]; locked: boolean }> => {
    if (!token) throw new Error(t('Not signed in.'));
    const sum = await getCommunitySummary(url, token, beachId);
    if (!sum.pro || sum.count === 0) return { summary: sum, finds: [], locked: !sum.pro };
    try {
      return { summary: sum, finds: await getCommunityFinds(url, token, beachId), locked: false };
    } catch (e) {
      if (isProRequired(e)) return { summary: sum, finds: [], locked: true };
      throw e;
    }
  }, [token, url, beachId]);

  const apply = useCallback((r: { summary: CommunitySummary; finds: CommunityFind[]; locked: boolean }) => {
    setSummary(r.summary);
    setFinds(r.finds);
    setLocked(r.locked);
    setError(null);
    setLoading(false);
  }, []);
  const fail = useCallback((e: unknown) => {
    setError(e instanceof Error ? e.message : String(e));
    setLoading(false);
  }, []);

  function load() {
    setLoading(true);
    fetchAll().then(apply, fail);
  }

  // Load on open, and again when Pro turns on (after a purchase) so the finds appear straight away.
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    fetchAll().then((r) => !cancelled && apply(r), (e) => !cancelled && fail(e));
    return () => { cancelled = true; };
  }, [token, fetchAll, apply, fail, isPro]);

  function moreActions(f: CommunityFind) {
    if (!token) return;
    const hide = (match: (x: CommunityFind) => boolean) => setFinds((list) => (list ?? []).filter((x) => !match(x)));
    const report = (reason: string) => {
      hide((x) => x.id === f.id);
      reportCommunityFind(url, token, f.id, reason).catch(() => {});
    };
    const block = () => {
      hide((x) => x.author === f.author);
      blockAuthor(url, token, f.author).catch(() => {});
    };
    if (Platform.OS === 'web') {
      report('other');
      return;
    }
    Alert.alert(f.title || categoryLabel(f.category), t('Shared by {{author_name}}', { author_name: f.author_name }), [
      { text: t('Report as inappropriate'), onPress: () => report('inappropriate') },
      { text: t('Report as spam'), onPress: () => report('spam') },
      { text: t('Report: shows a private spot'), onPress: () => report('location') },
      {
        text: t('Block {{author_name}}', { author_name: f.author_name }), style: 'destructive',
        onPress: () => Alert.alert(t('Block {{author_name}}?', { author_name: f.author_name }), t('You won’t see their finds anywhere in Tidecut. You can unblock them on your Profile.'), [
          { text: t('Cancel'), style: 'cancel' },
          { text: t('Block'), style: 'destructive', onPress: block },
        ]),
      },
      { text: t('Cancel'), style: 'cancel' },
    ]);
  }

  if (!token) return null;

  const count = summary?.count ?? 0;
  const area = summary?.scope === 'area';
  const place = scopePlace(summary);
  const header = (
    <View style={styles.headRow}>
      <Text style={[styles.h2, { color: p.text }]}>{area ? t('Hunters’ finds nearby') : t('Hunters’ finds here')}</Text>
      {count > 0 ? (
        <View style={[styles.countPill, { backgroundColor: p.accent }]}>
          <Text style={{ color: p.onAccent, fontWeight: '900', fontSize: 12 }}>{count}</Text>
        </View>
      ) : null}
    </View>
  );

  if (loading && !summary) {
    return (
      <View style={{ gap: 10 }}>
        {header}
        <Card style={styles.center}><ActivityIndicator /></Card>
      </View>
    );
  }

  if (error && !summary) {
    return (
      <View style={{ gap: 10 }}>
        {header}
        <Pressable onPress={load} accessibilityRole="button">
          <Card style={{ gap: 4 }}>
            <Text style={{ color: p.muted }}>{t('Couldn’t load hunters’ finds. {{error}}', { error: error })}</Text>
            <Text style={{ color: p.accent, fontWeight: '700' }}>{t('Try again')}</Text>
          </Card>
        </Pressable>
      </View>
    );
  }

  // Nobody has shared here yet.
  if (count === 0) {
    return (
      <View style={{ gap: 10 }}>
        {header}
        <Card style={styles.emptyCard}>
          <View style={{ width: 70, height: 70, borderRadius: 14, overflow: 'hidden' }}>
            <SceneBanner mood="sunset" height={70} leftPalm={0.5} rightPalm={0} style={{ borderRadius: 14 }} />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ color: p.text, fontWeight: '800' }}>{t('No shared finds here yet')}</Text>
            <Text style={{ color: p.muted, fontSize: 13, lineHeight: 18 }}>{t('Be the first: turn on “Share with the Tidecut community” when you log a find.')}</Text>
          </View>
        </Card>
      </View>
    );
  }

  // Free: how many, what kinds, and blurred-looking rows behind a lock.
  if (locked) {
    const kinds = summary ? categorySummary(summary.categories) : '';
    return (
      <View style={{ gap: 10 }}>
        {header}
        <Pressable onPress={() => openPaywall('community')} accessibilityRole="button"
          accessibilityLabel={t('{{count}} finds shared {{place}}. Unlock with Tidecut Pro', { count: count, place: place })}>
          <Card style={{ gap: 12, borderColor: p.accent }}>
            {[0, 1, 2].slice(0, Math.min(3, count)).map((i) => (
              <View key={i} style={[styles.ghostRow, { opacity: 0.55 - i * 0.15 }]}>
                <View style={[styles.thumb, { backgroundColor: p.cardHi, alignItems: 'center', justifyContent: 'center' }]}>
                  <Ionicons name="lock-closed" size={18} color={p.muted} />
                </View>
                <View style={{ flex: 1, gap: 6 }}>
                  <View style={[styles.ghostLine, { width: '70%', backgroundColor: p.cardHi }]} />
                  <View style={[styles.ghostLine, { width: '45%', backgroundColor: p.cardHi }]} />
                </View>
                <View style={[styles.ghostDot, { backgroundColor: p.cardHi }]} />
              </View>
            ))}
            <View style={{ gap: 4 }}>
              <Text style={{ color: p.text, fontWeight: '900', fontSize: 17 }}>{t('{{count}} finds shared {{place}} in the last {{days}} days', { count, place, days: summary?.days ?? 30 })}</Text>
              {kinds ? <Text style={{ color: p.muted }}>{kinds}{summary && summary.hunters > 1 ? t(' · by {{hunters}} hunters', { hunters: summary.hunters }) : ''}</Text> : null}
              {summary?.avg_score != null ? (
                <Text style={{ color: p.muted }}>{t('Found at an average score of {{avg_score}}', { avg_score: summary.avg_score })}</Text>
              ) : null}
            </View>
            <View style={[styles.unlock, { backgroundColor: p.accent }]}>
              <Ionicons name="lock-open" size={18} color={p.onAccent} />
              <Text style={{ color: p.onAccent, fontWeight: '900', fontSize: 16 }}>{t('See what they found')}</Text>
            </View>
          </Card>
        </Pressable>
      </View>
    );
  }

  const list = finds ?? [];
  const shown = showAll ? list : list.slice(0, SHOW_FIRST);
  return (
    <View style={{ gap: 10 }}>
      {header}
      {summary ? (
        <Text style={{ color: p.muted, fontSize: 13 }}>{t('{{categorySummary}} {{v}}in the last {{days}} days{{v2}}', { categorySummary: categorySummary(summary.categories), v: area ? `${place} ` : '', days: summary.days, v2: summary.avg_score != null ? t(' · average score {{avg_score}}', { avg_score: summary.avg_score }) : '' })}</Text>
      ) : null}
      {shown.map((f) => (
        <CommunityFindCard key={f.id} find={f} now={now} token={token} url={url} units={settings.units}
          onMore={f.mine ? undefined : () => moreActions(f)}
          onOpenPhoto={f.has_photo ? () => setViewing(f) : undefined} />
      ))}
      {list.length > SHOW_FIRST ? (
        <Pressable onPress={() => setShowAll((v) => !v)} accessibilityRole="button" style={styles.more}>
          <Text style={{ color: p.accent, fontWeight: '800' }}>{showAll ? t('Show fewer') : t('Show all {{length}}', { length: list.length })}</Text>
        </Pressable>
      ) : null}
      <Modal visible={!!viewing} transparent animationType="fade" onRequestClose={() => setViewing(null)}>
        <Pressable style={styles.viewer} onPress={() => setViewing(null)} accessibilityRole="button" accessibilityLabel={t('Close photo')}>
          {viewing ? (
            <>
              <Image source={communityPhotoSource(url, token, viewing.id)} style={styles.viewerPhoto} resizeMode="contain" />
              <Text style={{ color: '#fff', fontWeight: '900', fontSize: 18, textAlign: 'center' }}>
                {viewing.title || categoryLabel(viewing.category)}
              </Text>
              <Text style={{ color: 'rgba(255,255,255,0.7)', textAlign: 'center' }}>
                {viewing.mine ? t('You') : viewing.author_name} · {agoLabel(viewing.found_at, now)}
              </Text>
            </>
          ) : null}
        </Pressable>
      </Modal>
      <Text style={{ color: p.muted, fontSize: 12 }}>
        {area
          ? t('This beach is quiet lately, so these are from beaches nearby. Times are rounded and exact spots are never shown.')
          : t('Shared by hunters within a few miles. Times are rounded and exact spots are never shown.')}
      </Text>
    </View>
  );
}

function CommunityFindCard({ find: f, now, token, url, units, onMore, onOpenPhoto }: {
  find: CommunityFind; now: number; token: string; url: string; units: 'ft' | 'm';
  onMore?: () => void; onOpenPhoto?: () => void;
}) {
  const p = usePalette();
  const c = f.conditions;
  const details = [
    c ? lowTideOffset(c.hours_from_low) : null,
    c?.surf_ft != null ? t('surf {{formatHeight}}', { formatHeight: formatHeight(c.surf_ft, units, 1) }) : null,
    f.depth_in != null ? t('{{formatDepth}} deep', { formatDepth: formatDepth(f.depth_in, units) }) : null,
  ].filter(Boolean).join(' · ');
  return (
    <Card style={styles.findCard}>
      <Pressable onPress={onOpenPhoto} disabled={!onOpenPhoto} accessibilityRole="imagebutton"
        accessibilityLabel={onOpenPhoto ? 'Open photo' : undefined}>
        {f.has_photo ? (
          <Image source={communityPhotoSource(url, token, f.id)} style={[styles.thumb, { backgroundColor: p.cardHi }]} resizeMode="cover" />
        ) : (
          <View style={[styles.thumb, { backgroundColor: p.cardHi, alignItems: 'center', justifyContent: 'center' }]}>
            <MaterialCommunityIcons name={categoryIcon(f.category) as never} size={26} color={p.accent} />
          </View>
        )}
      </Pressable>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: p.text, fontWeight: '800', fontSize: 16 }} numberOfLines={1}>
          {f.title || categoryLabel(f.category)}
        </Text>
        <Text style={{ color: p.muted, fontSize: 13 }} numberOfLines={1}>
          {[milesAwayLabel(f.miles_away), f.mine ? t('You') : f.author_name, agoLabel(f.found_at, now)].filter(Boolean).join(' · ')}
        </Text>
        {details ? <Text style={{ color: p.muted, fontSize: 12 }} numberOfLines={1}>{details}</Text> : null}
        {f.detector_reading ? (
          <Text style={{ color: p.muted, fontSize: 12 }} numberOfLines={1}>{t('Reading: {{detector_reading}}', { detector_reading: f.detector_reading })}</Text>
        ) : null}
      </View>
      <View style={styles.right}>
        {c?.score != null ? (
          <>
            <ScoreBadge score={c.score} size={38} />
            <Text style={{ color: scoreNeon(c.score), fontSize: 10, fontWeight: '800', fontFamily: FONTS.extrabold }}>{t('SCORE')}</Text>
          </>
        ) : null}
        {onMore ? (
          <Pressable onPress={onMore} hitSlop={10} accessibilityRole="button" accessibilityLabel={t('Report or block')}>
            <Ionicons name="ellipsis-horizontal" size={18} color={p.muted} />
          </Pressable>
        ) : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 },
  h2: { fontFamily: FONTS.display, fontSize: 24, letterSpacing: 0.8 },
  countPill: { borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2 },
  center: { alignItems: 'center', padding: 20 },
  emptyCard: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  ghostRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  ghostLine: { height: 10, borderRadius: 5 },
  ghostDot: { width: 34, height: 34, borderRadius: 17 },
  thumb: { width: 64, height: 64, borderRadius: 12 },
  unlock: { flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', paddingVertical: 13, borderRadius: 12 },
  findCard: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10 },
  right: { alignItems: 'center', gap: 4, minWidth: 40 },
  more: { alignItems: 'center', paddingVertical: 8 },
  viewer: { flex: 1, backgroundColor: 'rgba(0,0,0,0.92)', alignItems: 'center', justifyContent: 'center', padding: 20, gap: 8 },
  viewerPhoto: { width: '100%', aspectRatio: 1, borderRadius: 12 },
});
