class Trimates < Formula
  desc "Three verifiers for your web app"
  homepage "https://github.com/atishaypahadiya/Trimates"
  url "https://registry.npmjs.org/trimates/-/trimates-0.2.2.tgz"
  sha256 "1353fced05edc15cbcfa77da5a77cea3ad9bf3e5fe15af70b4af48c8bde86d17"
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
