class Trimates < Formula
  desc "Three verifiers for your web app"
  homepage "https://github.com/atishaypahadiya/Trimates"
  url "https://registry.npmjs.org/trimates/-/trimates-0.2.0.tgz"
  sha256 "dfbf232770f0d8eb6d71bb551c3eaaf2912dd579d63274123f0bf3453530f3c8"
  license "MIT"

  depends_on "node"

  def install
    system "npm", "install", *std_npm_args
    bin.install_symlink libexec.glob("bin/*")
  end

  test do
    assert_match "trimates #{version}", shell_output("#{bin}/trimates --version")
  end
end
