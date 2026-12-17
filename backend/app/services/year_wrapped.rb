# The end-of-year recap ("Wrapped") for one family: for each kid, every chore they were awarded
# during the calendar year (Manila time), the coins it earned, its proof photos, and a few fun
# stats. Kids come back ranked most-chores-first (coins earned breaks a tie), so the screen can
# reveal the most helpful kid last.
#
# Only completed chores count: rejected/expired chores never earned anything, and open chores
# with proof are still waiting on a grown-up.
#
# The most helpful kid (ties included) gets a one-time coin award the presenter hands out live
# from the winner slide (award!), and the story closes on the Christmas exchange rate if one is
# scheduled for Dec 24-25, to nudge the kids to cash out.
class YearWrapped
  TIME_ZONE = "Asia/Manila".freeze
  WINNER_AWARD_COINS = 200

  def initialize(family:, year:, url_for:)
    @family = family
    @year = year.to_i
    @url_for = url_for
  end

  def as_json(*)
    kids = ranked_kids
    winner_ids = winners(kids).map { |k| k[:id] }

    {
      year: @year,
      award: {
        coins: WINNER_AWARD_COINS,
        child_ids: winner_ids,
        awarded: winner_ids.any? && winner_ids.all? { |id| award_tx_exists?(id) }
      },
      christmas_rate: christmas_rate,
      music: {
        background_url: attachment_url(@family.wrapped_background),
        drumroll_url: attachment_url(@family.wrapped_drumroll)
      },
      totals: {
        chores: kids.sum { |k| k[:chores_count] },
        coins: kids.sum { |k| k[:coins_earned] }.round(2),
        photos: kids.sum { |k| k[:chores].sum { |c| c[:photo_urls].size } }
      },
      kids: kids
    }
  end

  # Give each winner the award once. A second call (double tap, retry) changes nothing: the
  # unique (child, memo) index rejects the duplicate. Returns the kids newly awarded.
  def award!
    kids = ranked_kids
    awarded = []
    winners(kids).each do |k|
      next if award_tx_exists?(k[:id])

      begin
        CoinTransaction.create!(child_profile_id: k[:id], amount: WINNER_AWARD_COINS,
                                reason: :adjustment, memo: award_memo)
        awarded << k
      rescue ActiveRecord::RecordNotUnique
        next
      end
    end
    awarded
  end

  def award_memo
    "#{@year} Most Helpful Kid award"
  end

  private

  def ranked_kids
    kids = @family.child_profiles.with_attached_photo.map { |kid| kid_json(kid) }
    kids.sort_by { |k| [-k[:chores_count], -k[:coins_earned], k[:name]] }
  end

  # Everyone tied for first on the ranking keys; nobody if the top kid did no chores.
  def winners(kids)
    top = kids.first
    return [] if top.nil? || top[:chores_count].zero?

    kids.select { |k| k[:chores_count] == top[:chores_count] && k[:coins_earned] == top[:coins_earned] }
  end

  def award_tx_exists?(child_id)
    CoinTransaction.exists?(child_profile_id: child_id, memo: award_memo)
  end

  # The scheduled Dec 24-25 rate, if a grown-up set one, e.g. { dates: [...], peso_per_coin: 5.0 }.
  def christmas_rate
    dates = [Date.new(@year, 12, 24), Date.new(@year, 12, 25)]
    rows = @family.scheduled_exchange_rates.where(on_date: dates).order(:on_date).to_a
    return nil if rows.empty?

    { dates: rows.map(&:on_date), peso_per_coin: rows.map(&:peso_per_coin).max.to_f }
  end

  def attachment_url(attachment)
    attachment.attached? ? @url_for.call(attachment) : nil
  end

  def year_range
    zone = ActiveSupport::TimeZone[TIME_ZONE]
    start = zone.local(@year, 1, 1)
    start...(start + 1.year)
  end

  def kid_json(kid)
    chores = @family.chores.completed
                    .where(completed_by: kid, completed_at: year_range)
                    .order(:completed_at)
                    .with_attached_proof_photos
                    .to_a
    awards = CoinTransaction.chore_reward
                            .where(child_profile: kid, chore_id: chores.map(&:id))
                            .group(:chore_id).sum(:amount)

    chore_rows = chores.map do |c|
      {
        id: c.id,
        title: c.title,
        completed_at: c.completed_at,
        grade: c.grade,
        awarded: awards.fetch(c.id, 0).to_f,
        photo_urls: c.proof_photos.attached? ? c.proof_photos.map { |p| @url_for.call(p) } : []
      }
    end

    grades = chores.filter_map(&:grade)

    {
      id: kid.id,
      name: kid.name,
      color: kid.color,
      photo_url: kid.photo.attached? ? @url_for.call(kid.photo) : nil,
      # Coins in the bank right now (awards and cash-outs included), for the cash-out slide.
      balance: kid.balance.to_f,
      song_url: attachment_url(kid.wrapped_song),
      chores_count: chores.size,
      coins_earned: chore_rows.sum { |r| r[:awarded] }.round(2),
      average_grade: grades.empty? ? nil : (grades.sum.to_f / grades.size).round(1),
      five_star_count: grades.count(5),
      top_chore: top_chore(chores),
      busiest_month: busiest_month(chores),
      chores: chore_rows
    }
  end

  # The chore title this kid did most often (case-insensitive), e.g. "Wash the dishes" x 12.
  def top_chore(chores)
    return nil if chores.empty?

    groups = chores.group_by { |c| c.title.strip.downcase }
    _, best = groups.max_by { |_, list| [list.size, -list.first.completed_at.to_f] }
    { title: best.first.title.strip, count: best.size }
  end

  # The calendar month (1-12, Manila time) with the most chores.
  def busiest_month(chores)
    return nil if chores.empty?

    by_month = chores.group_by { |c| c.completed_at.in_time_zone(TIME_ZONE).month }
    month, list = by_month.max_by { |m, list| [list.size, -m] }
    { month: month, count: list.size }
  end
end
