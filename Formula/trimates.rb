class Trimates < Formula
  desc "Three verifiers for your web app"
  homepage "https://github.com/atishaypahadiya/Trimates"
  url "https://registry.npmjs.org/trimates/-/trimates-0.0.1.tgz"
  sha256 "7d824a2fbd36e49b4a9776b1255e73486d39f0c5e20a0e2e1759835ef771b953"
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
