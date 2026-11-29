// Team Stats: a season's results summed up per competition — matches, wins,
// draws, losses and goals — read from the fixture details on the Match Info
// screen. One section per match type, under the same division filter the
// Players tab uses, and a hand-over sheet with a picture of each section.

import { useState } from 'react';
import {
  Block, BlockTitle, List, ListButton,
  Segmented, SegmentedButton,
} from 'konsta/react';
import { useSettings } from '../settings.jsx';
import { computeTeamStats } from '../store.jsx';
import { buildTeamStatsPhotos } from '../photos.js';
import { Icon } from '../icons.js';
import { haptic } from '../haptics.js';

// The same seven figures in every section, in the order the season screen
// shows them.
const ROWS = [
  { key: 'matches', label: 'Matches' },
  { key: 'wins', label: 'Wins' },
  { key: 'draws', label: 'Draws' },
  { key: 'losses', label: 'Losses' },
  { key: 'goalsFor', label: 'Goals For' },
  { key: 'goalsAgainst', label: 'Goals Against' },
  { key: 'difference', label: 'Goal Difference' },
];

const signed = (n) => (n > 0 ? `+${n}` : String(n));

export default function TeamStats({ season, matches, onPhotos }) {
  const { competitions, matchTypes } = useSettings();
  // Division filter: '__all' counts every game, a value counts only those
  // games. All is the default.
  const [compFilter, setCompFilter] = useState('__all');

  // Label for the photos — empty string means every division.
  const division = compFilter === '__all' ? '' : compFilter;

  // The division options the season's matches actually use, ordered as the
  // divisions are listed in Settings; values missing from that list follow
  // alphabetically. Only offered when at least one game carries a division.
  const compOptions = (() => {
    const present = new Set();
    matches.forEach((r) => {
      const v =
        r.match && typeof r.match.competition === 'string'
          ? r.match.competition.trim()
          : '';
      if (v) present.add(v);
    });
    return [
      ...competitions.filter((c) => present.has(c)),
      ...[...present]
        .filter((v) => !competitions.includes(v))
        .sort((a, b) => a.localeCompare(b)),
    ];
  })();

  const filtered =
    compFilter === '__all'
      ? matches
      : matches.filter(
          (r) =>
            r.match &&
            typeof r.match.competition === 'string' &&
            r.match.competition.trim() === compFilter
        );

  const sections = computeTeamStats(filtered, matchTypes);

  if (matches.length === 0) {
    return (
      <Block strong inset className="text-center text-gray-500 dark:text-gray-400">
        Team stats appear once this season has matches in it.
      </Block>
    );
  }

  return (
    <>
      {compOptions.length > 0 && (
        <div className="mx-4 mb-2">
          <Segmented strong rounded>
            <SegmentedButton
              strong
              rounded
              active={compFilter === '__all'}
              onClick={() => {
                haptic('tick');
                setCompFilter('__all');
              }}
            >
              All
            </SegmentedButton>
            {compOptions.map((c) => (
              <SegmentedButton
                key={c}
                strong
                rounded
                active={compFilter === c}
                onClick={() => {
                  haptic('tick');
                  setCompFilter(c);
                }}
              >
                {c}
              </SegmentedButton>
            ))}
          </Segmented>
        </div>
      )}

      {sections.length === 0 && (
        <Block strong inset className="text-center text-gray-500 dark:text-gray-400">
          No matches {division ? `in ${division}` : 'in this season'} yet.
        </Block>
      )}

      {sections.map((section) => (
        <div key={section.key}>
          <BlockTitle className="mb-2">
            {section.label}{' '}
            <span className="font-normal text-gray-500 dark:text-gray-400">
              ({section.matches} match{section.matches === 1 ? '' : 'es'}
              {section.unread > 0
                ? ` · ${section.unread} without a result`
                : ''}
              )
            </span>
          </BlockTitle>
          <div className="mx-2 mt-1 overflow-hidden rounded-2xl border border-black/10 bg-white dark:border-white/15 dark:bg-[#1c1c1e]">
            <table className="w-full table-fixed border-collapse">
              <thead>
                <tr>
                  {ROWS.map((row) => (
                    <th
                      key={row.key}
                      className="border-r border-black/10 px-0 py-1.5 align-middle last:border-r-0 dark:border-white/15"
                    >
                      <span className="block break-words text-[9px] font-semibold leading-tight text-gray-500 dark:text-gray-400">
                        {row.label}
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr className="border-t border-black/10 dark:border-white/15">
                  {ROWS.map((row) => {
                    const value =
                      row.key === 'difference'
                        ? signed(section.difference)
                        : String(section[row.key]);
                    return (
                      <td
                        key={row.key}
                        className="border-r border-black/10 px-0.5 py-2 text-center text-[15px] font-semibold tabular-nums last:border-r-0 dark:border-white/15"
                      >
                        {value}
                      </td>
                    );
                  })}
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      ))}

      {sections.length > 0 && (
        <>
          <Block className="!mt-2 text-[12px] leading-relaxed text-gray-500 dark:text-gray-400">
            Counted from the saved matches in this season, from the Type chosen on
            each match&apos;s Match Info screen — League, Cup, League Cup and County
            Cup as listed in Settings. Home or Away and Result are read together: the
            result is written home side first, so 3-1 at home and 1-3 away are both
            wins, and the goals before the dash are yours at home, after it away. A
            match without Home or Away counts as a home game; one whose result cannot
            be read still counts in Matches, but not in Wins, Draws, Losses or the
            goals. Total adds up every competition below it; the division picked at
            the top narrows them all — All counts every game in the season. A
            competition with no games played is left out.
          </Block>

          <BlockTitle className="mt-2">Export</BlockTitle>
          <List strong inset>
            <ListButton
              onClick={() => {
                haptic('archived');
                onPhotos(buildTeamStatsPhotos(season.name, division, sections));
              }}
            >
              <span className="inline-flex items-center gap-2">
                <Icon name="camera" size={20} />
                Export To Photos
              </span>
            </ListButton>
          </List>
          <Block className="!mt-1 text-[12px] text-gray-500 dark:text-gray-400">
            One picture per section — Total first, then each competition with games
            in it — exactly as the tables read, with the division picked at the top.
            Save them to your camera roll or share them from the sheet.
          </Block>
        </>
      )}
    </>
  );
}
