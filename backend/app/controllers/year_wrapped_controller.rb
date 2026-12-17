# GET /year_wrapped?year=2026 - the admin-only end-of-year recap (see YearWrapped).
# Defaults to the current year in Manila time.
class YearWrappedController < ApplicationController
  before_action :authenticate_admin!

  def show
    year = params[:year].presence&.to_i || Time.current.in_time_zone(YearWrapped::TIME_ZONE).year
    return render json: { error: "invalid year" }, status: :bad_request unless (2000..2100).cover?(year)

    render json: YearWrapped.new(family: current_family, year: year, url_for: method(:url_for)).as_json
  end
end
