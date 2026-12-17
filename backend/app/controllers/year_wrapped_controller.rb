# GET /year_wrapped?year=2026 - the admin-only end-of-year recap (see YearWrapped).
# Defaults to the current year in Manila time.
class YearWrappedController < ApplicationController
  before_action :authenticate_admin!

  def show
    return render json: { error: "invalid year" }, status: :bad_request unless valid_year?

    render json: wrapped.as_json
  end

  # POST /year_wrapped/award?year=2026 - the presenter hands the most helpful kid(s) their award
  # live from the winner slide. Safe to call twice; returns the refreshed recap either way.
  def award
    return render json: { error: "invalid year" }, status: :bad_request unless valid_year?

    newly = wrapped.award!
    newly.each do |kid|
      PushNotifier.notify_family(
        current_family,
        title: "Si #{kid[:name]} ang Pinakamatulunging Anak ng #{year}!",
        body: "+#{YearWrapped::WINNER_AWARD_COINS} na bonus coins para sa pagtulong sa ating tahanan",
        url: "/",
      )
    end

    render json: wrapped.as_json
  end

  # PUT /year_wrapped/music (multipart) - upload the soundtrack. Any of: background, drumroll,
  # songs[<child_profile_id>]. Audio only; each upload replaces that slot's previous file.
  def music
    files = { background: params[:background], drumroll: params[:drumroll] }.compact
    songs = params[:songs].respond_to?(:to_unsafe_h) ? params[:songs].to_unsafe_h : {}
    all = files.values + songs.values
    return render json: { error: "no files" }, status: :bad_request if all.empty?
    unless all.all? { |f| f.respond_to?(:content_type) && f.content_type.to_s.start_with?("audio/") }
      return render json: { error: "audio files only" }, status: :unprocessable_entity
    end

    kids = songs.keys.index_with { |id| current_family.child_profiles.find(id) }
    current_family.wrapped_background.attach(files[:background]) if files[:background]
    current_family.wrapped_drumroll.attach(files[:drumroll]) if files[:drumroll]
    songs.each { |id, file| kids[id].wrapped_song.attach(file) }

    render json: wrapped.as_json
  end

  private

  def year
    @year ||= params[:year].presence&.to_i || Time.current.in_time_zone(YearWrapped::TIME_ZONE).year
  end

  def valid_year?
    (2000..2100).cover?(year)
  end

  def wrapped
    YearWrapped.new(family: current_family, year: year, url_for: method(:url_for))
  end
end
