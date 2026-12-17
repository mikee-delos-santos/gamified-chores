# A short note on a ledger entry (e.g. "2026 Wrapped award"). Additive and nullable, so existing
# rows are untouched. The partial unique index makes a memo'd award land at most once per kid,
# which is what keeps the Wrapped award button idempotent even if it is tapped twice.
class AddMemoToCoinTransactions < ActiveRecord::Migration[8.1]
  def change
    add_column :coin_transactions, :memo, :string
    add_index :coin_transactions, [:child_profile_id, :memo], unique: true, where: "memo IS NOT NULL"
  end
end
