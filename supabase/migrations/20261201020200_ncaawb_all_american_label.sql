-- College basketball (session B): no consensus All-America team exists for women, so the
-- women's rows in seed/ncaab_awards.json are the AP first team, and the honor says so.
update public.honor_kinds
set label = 'AP All-American'
where sport_id = 'ncaawb' and honor = 'all_american';
