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
        title: "#{kid[:name]} is the Most Helpful Kid of #{year}!",
        body: "+#{YearWrapped::WINNER_AWARD_COINS} bonus coins for helping our home",
        url: "/",
      )
    end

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
