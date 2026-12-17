# The end-of-year recap ("Wrapped") for one family: for each kid, every chore they were awarded
# during the calendar year (Manila time), the coins it earned, its proof photos, and a few fun
# stats. Kids come back ranked most-chores-first (coins earned breaks a tie), so the screen can
# reveal the most helpful kid last.
#
# Only completed chores count: rejected/expired chores never earned anything, and open chores
# with proof are still waiting on a grown-up.
class YearWrapped
  TIME_ZONE = "Asia/Manila".freeze

  def initialize(family:, year:, url_for:)
    @family = family
    @year = year.to_i
    @url_for = url_for
  end

  def as_json(*)
    kids = @family.child_profiles.with_attached_photo.map { |kid| kid_json(kid) }
    kids.sort_by! { |k| [-k[:chores_count], -k[:coins_earned], k[:name]] }

    {
      year: @year,
      totals: {
        chores: kids.sum { |k| k[:chores_count] },
        coins: kids.sum { |k| k[:coins_earned] }.round(2),
        photos: kids.sum { |k| k[:chores].sum { |c| c[:photo_urls].size } }
      },
      kids: kids
    }
  end

  private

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
