require "rails_helper"

RSpec.describe "GET /year_wrapped", type: :request do
  let!(:family) { Family.create!(name: "Test Family") }
  let!(:admin) do
    User.create!(family: family, name: "Admin", email: "admin@example.com",
                 password: "password123", password_confirmation: "password123")
  end
  let!(:julia) { ChildProfile.create!(family: family, name: "Julia", color: "pink") }
  let!(:cyrus) { ChildProfile.create!(family: family, name: "Cyrus", color: "black") }

  def auth_headers(user)
    token = JsonWebToken.encode({ user_id: user.id, family_id: user.family_id })
    { "Authorization" => "Bearer #{token}" }
  end

  def manila(*args)
    ActiveSupport::TimeZone["Asia/Manila"].local(*args)
  end

  # A completed chore with its ledger entry, the way Chores::Approver writes it.
  def done(kid, title:, at:, grade: 5, reward: 2, photo: false)
    chore = Chore.create!(family: family, created_by: admin, title: title, reward_coins: reward,
                          status: :completed, completed_by: kid, completed_at: at, grade: grade)
    CoinTransaction.create!(child_profile: kid, chore: chore, amount: chore.award_for(grade),
                            reason: :chore_reward)
    if photo
      chore.proof_photos.attach(io: File.open(Rails.root.join("spec/fixtures/files/proof.png")),
                                filename: "proof.png", content_type: "image/png")
    end
    chore
  end

  it "requires an admin" do
    get "/year_wrapped"
    expect(response).to have_http_status(:unauthorized)
  end

  it "ranks kids by chores done and returns their chores, photos and stats" do
    done(julia, title: "Dishes", at: manila(2026, 9, 3), photo: true)
    done(julia, title: "dishes ", at: manila(2026, 9, 10), grade: 4)
    done(julia, title: "Sweep", at: manila(2026, 11, 1), grade: 3)
    done(cyrus, title: "Laundry", at: manila(2026, 10, 5))
    # Outside the year in Manila time (Dec 31 2025 23:30 Manila) - not counted.
    done(cyrus, title: "Old", at: manila(2025, 12, 31, 23, 30))
    # Rejected and open chores never count.
    Chore.create!(family: family, created_by: admin, title: "Nope", reward_coins: 1, status: :rejected,
                  completed_by: cyrus, completed_at: manila(2026, 10, 6))

    get "/year_wrapped", params: { year: 2026 }, headers: auth_headers(admin)

    expect(response).to have_http_status(:ok)
    json = JSON.parse(response.body)
    expect(json["year"]).to eq(2026)
    expect(json["kids"].map { |k| k["name"] }).to eq(%w[Julia Cyrus])

    j = json["kids"].first
    expect(j["chores_count"]).to eq(3)
    # 2 + 1.6 + 1.2
    expect(j["coins_earned"]).to eq(4.8)
    expect(j["average_grade"]).to eq(4.0)
    expect(j["five_star_count"]).to eq(1)
    expect(j["top_chore"]).to eq("title" => "Dishes", "count" => 2)
    expect(j["busiest_month"]).to eq("month" => 9, "count" => 2)
    expect(j["chores"].map { |c| c["title"] }).to eq(["Dishes", "dishes ", "Sweep"])
    expect(j["chores"].first["photo_urls"].size).to eq(1)

    expect(json["kids"].last["chores_count"]).to eq(1)
    expect(json["totals"]).to eq("chores" => 4, "coins" => 6.8, "photos" => 1)
  end

  it "breaks a chore-count tie on coins earned" do
    done(julia, title: "A", at: manila(2026, 5, 1), grade: 2)
    done(cyrus, title: "B", at: manila(2026, 5, 1), grade: 5)

    get "/year_wrapped", params: { year: 2026 }, headers: auth_headers(admin)

    expect(JSON.parse(response.body)["kids"].map { |k| k["name"] }).to eq(%w[Cyrus Julia])
  end

  it "only shows the admin's own family" do
    other = Family.create!(name: "Other")
    stranger = ChildProfile.create!(family: other, name: "Stranger")

    get "/year_wrapped", params: { year: 2026 }, headers: auth_headers(admin)

    names = JSON.parse(response.body)["kids"].map { |k| k["name"] }
    expect(names).not_to include(stranger.name)
  end

  describe "winner award and Christmas rate" do
    before do
      done(julia, title: "Dishes", at: manila(2026, 11, 3))
      done(julia, title: "Sweep", at: manila(2026, 11, 4))
      done(cyrus, title: "Laundry", at: manila(2026, 11, 5))
    end

    it "reports the award as not yet given, with the winner and their balance" do
      get "/year_wrapped", params: { year: 2026 }, headers: auth_headers(admin)

      json = JSON.parse(response.body)
      expect(json["award"]).to eq("coins" => 200, "child_ids" => [julia.id], "awarded" => false)
      expect(json["kids"].first["balance"]).to eq(4.0)
      expect(json["christmas_rate"]).to be_nil
    end

    it "awards the winner once, even when called twice" do
      2.times { post "/year_wrapped/award", params: { year: 2026 }, headers: auth_headers(admin) }

      expect(response).to have_http_status(:ok)
      json = JSON.parse(response.body)
      expect(json["award"]["awarded"]).to be(true)
      expect(julia.coin_transactions.where(memo: "2026 Most Helpful Kid award").count).to eq(1)
      expect(julia.reload.balance).to eq(204)
      expect(cyrus.reload.balance).to eq(2)
      # The award is a bonus, not chore coins, so it doesn't change the ranking stats.
      expect(json["kids"].first["coins_earned"]).to eq(4.0)
      expect(json["kids"].first["balance"]).to eq(204.0)
    end

    it "requires an admin to award" do
      post "/year_wrapped/award", params: { year: 2026 }
      expect(response).to have_http_status(:unauthorized)
      expect(CoinTransaction.where.not(memo: nil)).to be_empty
    end

    it "shows the Christmas rate when Dec 24-25 are scheduled" do
      family.scheduled_exchange_rates.create!(on_date: Date.new(2026, 12, 24), peso_per_coin: 5)
      family.scheduled_exchange_rates.create!(on_date: Date.new(2026, 12, 25), peso_per_coin: 5)

      get "/year_wrapped", params: { year: 2026 }, headers: auth_headers(admin)

      expect(JSON.parse(response.body)["christmas_rate"])
        .to eq("dates" => ["2026-12-24", "2026-12-25"], "peso_per_coin" => 5.0)
    end
  end

  describe "PUT /year_wrapped/music" do
    def audio(name = "track.mp3", type = "audio/mpeg")
      Rack::Test::UploadedFile.new(Rails.root.join("spec/fixtures/files/proof.png"), type, original_filename: name)
    end

    it "stores the background, drumroll and per-kid songs and returns their urls" do
      put "/year_wrapped/music",
          params: { background: audio("bg.mp3"), drumroll: audio("roll.mp3"), songs: { julia.id.to_s => audio("j.mp3") } },
          headers: auth_headers(admin)

      expect(response).to have_http_status(:ok)
      json = JSON.parse(response.body)
      expect(json["music"]["background_url"]).to be_present
      expect(json["music"]["drumroll_url"]).to be_present
      songs = json["kids"].to_h { |k| [k["name"], k["song_url"]] }
      expect(songs["Julia"]).to be_present
      expect(songs["Cyrus"]).to be_nil
    end

    it "rejects non-audio files" do
      put "/year_wrapped/music", params: { background: audio("x.png", "image/png") }, headers: auth_headers(admin)
      expect(response).to have_http_status(:unprocessable_entity)
      expect(family.reload.wrapped_background).not_to be_attached
    end

    it "won't attach a song to another family's kid" do
      stranger = ChildProfile.create!(family: Family.create!(name: "Other"), name: "Stranger")
      put "/year_wrapped/music", params: { songs: { stranger.id.to_s => audio } }, headers: auth_headers(admin)
      expect(response).to have_http_status(:not_found)
      expect(stranger.reload.wrapped_song).not_to be_attached
    end

    it "requires an admin" do
      put "/year_wrapped/music", params: { background: audio }
      expect(response).to have_http_status(:unauthorized)
    end
  end
end
