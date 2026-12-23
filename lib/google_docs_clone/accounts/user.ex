defmodule GoogleDocsClone.Accounts.User do
  use Ecto.Schema
  import Ecto.Changeset

  schema "users" do
    field :email, :string
    field :name, :string
    field :password, :string, virtual: true, redact: true
    field :hashed_password, :string, redact: true
    field :invite_code, :string, virtual: true, redact: true

    timestamps(type: :utc_datetime)
  end

  @doc "Requires `required_invite_code` unless it is nil."
  def registration_changeset(user, attrs, required_invite_code) do
    user
    |> cast(attrs, [:email, :name, :invite_code])
    |> validate_required([:email, :name])
    |> validate_format(:email, ~r/^[^@,;\s]+@[^@,;\s]+$/,
      message: "must have the @ sign and no spaces"
    )
    |> validate_length(:email, max: 160, message: "is too long")
    |> validate_length(:name, max: 40, message: "is too long")
    |> validate_invite_code(required_invite_code)
    |> unique_constraint(:email)
    |> password_changeset(attrs)
  end

  def password_changeset(user, attrs) do
    user
    |> cast(attrs, [:password])
    |> validate_required([:password])
    |> validate_length(:password, min: 12, message: "must have at least 12 characters")
    # Bcrypt ignores everything after 72 bytes.
    |> validate_length(:password, max: 72, count: :bytes, message: "is too long")
    |> hash_password()
  end

  @doc "Takes equally long when there is no user, so it doesn't reveal which emails exist."
  def valid_password?(%__MODULE__{hashed_password: hashed_password}, password) do
    Bcrypt.verify_pass(password, hashed_password)
  end

  def valid_password?(nil, _password), do: Bcrypt.no_user_verify()

  defp validate_invite_code(changeset, nil), do: changeset

  defp validate_invite_code(changeset, required) do
    if Plug.Crypto.secure_compare(get_field(changeset, :invite_code) || "", required),
      do: changeset,
      else: add_error(changeset, :invite_code, "is not valid")
  end

  defp hash_password(%{valid?: false} = changeset), do: changeset

  defp hash_password(changeset) do
    changeset
    |> put_change(:hashed_password, Bcrypt.hash_pwd_salt(get_change(changeset, :password)))
    |> delete_change(:password)
  end
end
